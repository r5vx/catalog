/** Waits for `work`, but only `ms` long: then the answer is `otherwise`, and the work goes on behind it. */
export const atMost = <T, O = undefined>(ms: number, work: Promise<T>, otherwise?: O): Promise<T | O> =>
	new Promise<T | O>((resolve, reject) => {
		const timer = setTimeout(() => resolve(otherwise as O), ms);
		timer.unref?.();
		work.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error) => {
				clearTimeout(timer);
				reject(error);
			}
		);
	});
