/**
 * The browser's speech workers for captions: Whisper (q8) in one WASM thread for word timing
 * (base.en) and for captions when the computer's native recognizer can't hear the language or
 * can't run (tiny.en for English, multilingual tiny for other languages); and Opus-MT translation
 * for captions whose language differs from the profile's subtitle language.
 */
import { pipeline, env } from '@huggingface/transformers';
import type { WhisperWord } from './autoCaptionCues';
import { FROM_ENGLISH, TO_ENGLISH, type TranslationModel } from './captionLanguages';

type Hear = (audio: Float32Array, options: object) => Promise<{ text?: string; chunks?: WhisperWord[] }>;
type Translate = (text: string, options?: object) => Promise<{ translation_text?: string } | { translation_text?: string }[]>;
type HearModel = 'base' | 'tiny' | 'tiny-multi';
const HEAR_MODELS: Record<HearModel, string> = {
	base: 'Xenova/whisper-base.en',
	tiny: 'Xenova/whisper-tiny.en',
	'tiny-multi': 'Xenova/whisper-tiny'
};
const hearers = new Map<HearModel, Promise<Hear>>();
const translators = new Map<string, Promise<Translate>>();

function setUp(): void {
	env.allowLocalModels = false;
	env.useBrowserCache = true;
	const wasm = env.backends.onnx.wasm;
	if (wasm) wasm.numThreads = 1;
}

function getHear(model: HearModel = 'base'): Promise<Hear> {
	let hearPromise = hearers.get(model);
	if (!hearPromise) {
		setUp();
		hearPromise = pipeline('automatic-speech-recognition', HEAR_MODELS[model], { dtype: 'q8', device: 'wasm' }) as unknown as Promise<Hear>;
		hearers.set(model, hearPromise);
		hearPromise.catch(() => {
			if (hearers.get(model) === hearPromise) hearers.delete(model);
		});
	}
	return hearPromise;
}

/** The translation model for one hop: English is always one side (two hops go through English). */
function translationFor(from: string, to: string): TranslationModel | null {
	if (to === 'en') return TO_ENGLISH[from] ?? null;
	if (from === 'en') return FROM_ENGLISH[to] ?? null;
	return null;
}

function getTranslator(model: string): Promise<Translate> {
	let work = translators.get(model);
	if (!work) {
		setUp();
		work = pipeline('translation', model, { dtype: 'q8', device: 'wasm' }) as unknown as Promise<Translate>;
		translators.set(model, work);
		work.catch(() => {
			if (translators.get(model) === work) translators.delete(model);
		});
	}
	return work;
}

self.onmessage = async (event: MessageEvent) => {
	const message = event.data as { kind?: string; id?: number; audio?: ArrayBuffer; model?: string; texts?: string[]; from?: string; to?: string; language?: string };
	if (message?.kind === 'ready') {
		const model: HearModel = message.model === 'tiny' ? 'tiny' : message.model === 'tiny-multi' ? 'tiny-multi' : 'base';
		try {
			await getHear(model);
			self.postMessage({ kind: 'ready' });
		} catch (error) {
			self.postMessage({ kind: 'ready', error: String(error) });
		}
		return;
	}
	if (message?.kind === 'translate') {
		if (typeof message.id !== 'number' || !Array.isArray(message.texts)) return;
		try {
			const choice = translationFor(String(message.from ?? ''), String(message.to ?? ''));
			if (!choice) throw new Error('no-translation');
			const translate = await getTranslator(choice.model);
			const translations: string[] = [];
			for (const text of message.texts) {
				const out = await translate(`${choice.prefix ?? ''}${String(text ?? '')}`, { max_new_tokens: 256 });
				const first = Array.isArray(out) ? out[0] : out;
				translations.push(String(first?.translation_text ?? '').trim());
			}
			self.postMessage({ id: message.id, translations });
		} catch (error) {
			self.postMessage({ id: message.id, error: String((error as Error)?.message || error) });
		}
		return;
	}
	if (typeof message?.id !== 'number' || !message.audio) return;
	const model: HearModel = message.model === 'tiny' ? 'tiny' : message.model === 'tiny-multi' ? 'tiny-multi' : 'base';
	try {
		const hear = await getHear(model);
		const options: Record<string, unknown> = { return_timestamps: 'word' };
		if (model === 'tiny-multi' && message.language) {
			options.language = message.language;
			options.task = 'transcribe';
		}
		const result = await hear(new Float32Array(message.audio), options);
		const chunks = (result?.chunks ?? []).filter((chunk) => chunk.timestamp?.[0] != null);
		self.postMessage({ id: message.id, chunks });
	} catch (error) {
		self.postMessage({ id: message.id, error: String(error) });
	}
};
