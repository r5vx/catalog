const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", '#39': "'", '#x27': "'", lt: '<', gt: '>', nbsp: ' ' };

/**
 * Just the words of writing from other sites (reviews, what AniList says about a person), which
 * comes with Markdown and HTML in it: "**Overall:** a marvel", "<em>Dune</em>", "[Blog](https://…)".
 */
export function plainWriting(text: string | null | undefined): string {
	return (text ?? '')
		.replace(/\r\n?/g, '\n')
		.replace(/~!|!~/g, '')
		.replace(/<br\s*\/?>|<\/p>/gi, '\n')
		.replace(/<\/?[a-z][^>\n]*>/gi, '')
		.replace(/!?\[([^\]\n]*)\]\([^)\n]+\)/g, '$1')
		// Stars and underscores around some words, never inside one ("file_name_2", "5*", "f*** that").
		.replace(/(?<![\w*])(\*\*\*|\*\*)(?=[^\s*])(.+?)(?:(?<=[^\w\s*])\1|(?<=[^\s*])\1(?![\w*]))/gs, '$2')
		.replace(/(?<![\w_])__(?=[^\s_])(.+?)(?:(?<=[^\w\s])__|(?<=[^\s_])__(?![\w_]))/gs, '$1')
		.replace(/(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![\w*])/g, '$1')
		.replace(/(?<![\w_])_(?=[^\s_])([^_\n]+?)(?<=[^\s_])_(?![\w_])/g, '$1')
		// (One half of a pair: the review was cut at its longest length.)
		.replace(/(?<![\w*])\*\*(?=\w)/g, '')
		.replace(/^(?:#{1,6}|>) +/gm, '')
		.replace(/&(amp|quot|apos|lt|gt|nbsp|#39|#x27);/gi, (_, name: string) => ENTITIES[name.toLowerCase()])
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}
