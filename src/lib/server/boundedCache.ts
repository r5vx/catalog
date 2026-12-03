export function keepBounded<K, V>(cache: Map<K, V>, key: K, value: V, limit: number): void {
	cache.delete(key);
	cache.set(key, value);
	while (cache.size > limit) {
		const oldest = cache.keys().next();
		if (oldest.done) break;
		cache.delete(oldest.value);
	}
}
