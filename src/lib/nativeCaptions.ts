const tracks = new WeakMap<HTMLVideoElement, TextTrack>();

export function showNativeCaptions(video: HTMLVideoElement, cues: VTTCue[]) {
	let track = tracks.get(video);
	if (!track) {
		track = video.addTextTrack('subtitles', 'Subtitles', 'en');
		tracks.set(video, track);
	}
	const current = track;
	current.mode = 'hidden';
	for (const cue of cues) current.addCue(cue);
	current.mode = 'showing';
	return () => {
		current.mode = 'hidden';
		while (current.cues?.length) current.removeCue(current.cues[0]);
		current.mode = 'disabled';
	};
}
