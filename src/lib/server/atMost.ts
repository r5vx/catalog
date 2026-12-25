/** Waits for `work`, but only `ms` long: then the answer is `otherwise`, and the work goes on behind it. */
export const atMost = <T, O = undefined>(ms: number, work: Promise<T>, otherwise?: O): Promise<T | O> =>
	Promise.race([work, new Promise<O>((done) => setTimeout(done, ms, otherwise as O).unref?.())]);
