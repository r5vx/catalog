/**
 * Mono mixdown for the sound auto-timing and skip finding hear. Playback keeps the browser's own
 * mix; this is only the signal the speech model is given.
 *
 * Stereo is the plain average. Multi-channel sound (5.1, 7.1, quad) follows the usual downmix
 * weights: dialogue is mostly in the centre channel, and averaging six or eight channels equally
 * buried it under the surrounds and music (a noisy 5.1 film was missed by the speech check at
 * every moment with a plain average, while the centre kept it clear). The LFE channel is left
 * out: it holds rumble, not speech.
 */
export function monoChannels(channels: Float32Array[]): Float32Array {
	const count = channels.length;
	if (!count) return new Float32Array(0);
	if (count === 1) return channels[0].slice();
	const length = channels[0].length;
	const out = new Float32Array(length);
	if (count === 2) {
		const [left, right] = channels;
		for (let i = 0; i < length; i++) out[i] = 0.5 * (left[i] + right[i]);
		return out;
	}
	// Web Audio's channel orders: 4 = L R SL SR; 6 = L R C LFE SL SR; 8 = L R C LFE SL SR SBL SBR.
	const weights = count === 4
		? [0.5, 0.5, 0.3535533905932738, 0.3535533905932738]
		: count === 6
			? [0.5, 0.5, 0.7071067811865476, 0, 0.3535533905932738, 0.3535533905932738]
			: count === 8
				? [0.5, 0.5, 0.7071067811865476, 0, 0.3535533905932738, 0.3535533905932738, 0.3535533905932738, 0.3535533905932738]
				: null;
	if (!weights) {
		// An unlisted layout: the plain average, as before.
		for (const channel of channels) for (let i = 0; i < length; i++) out[i] += channel[i] / count;
		return out;
	}
	for (let c = 0; c < count; c++) {
		const weight = weights[c];
		if (!weight) continue;
		const channel = channels[c];
		for (let i = 0; i < length; i++) out[i] += weight * channel[i];
	}
	return out;
}

/** The same from a decoded Web Audio buffer. */
export function monoBuffer(buffer: AudioBuffer): Float32Array {
	const channels: Float32Array[] = [];
	for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
	return monoChannels(channels);
}
