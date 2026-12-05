export const MAX_VOLUME = 4;
const MAX_MAKEUP = 8;

export function protectAudioPeak(sample: number): number {
	const knee = 0.9;
	const level = Math.abs(sample);
	return level <= knee ? sample : Math.sign(sample) * (knee + (1 - knee) * Math.tanh((level - knee) / (1 - knee)));
}

export function createPlayerGain(context: BaseAudioContext, input: AudioNode, destination: AudioNode) {
	const dry = context.createGain();
	const compressor = context.createDynamicsCompressor();
	const makeup = context.createGain();
	const limiter = context.createWaveShaper();
	limiter.curve = Float32Array.from({ length: 4097 }, (_, i) => 0.98 * protectAudioPeak((i / 2048 - 1) * MAX_MAKEUP / 0.98));
	compressor.attack.value = 0.003;
	compressor.release.value = 0.12;
	input.connect(dry).connect(destination);
	input.connect(compressor).connect(makeup).connect(limiter).connect(destination);
	makeup.gain.value = 0;
	return {
		set(volume: number) {
			const boost = Math.max(0, (volume - 1) / (MAX_VOLUME - 1));
			dry.gain.value = boost ? 0 : volume;
			compressor.threshold.value = -28 * boost;
			compressor.knee.value = 14 * boost;
			compressor.ratio.value = 1 + 4 * boost;
			makeup.gain.value = boost ? volume * (1 + boost * 0.65) / MAX_MAKEUP : 0;
		},
		disconnect() {
			dry.disconnect();
			limiter.disconnect();
		}
	};
}
