export function releaseDownloads({ owner, repo, tag, version, installerName }) {
	const base = `https://github.com/${owner}/${repo}/releases/download/${tag}`;
	const assets = [
		['Windows', 'x64', installerName],
		['macOS', 'Apple silicon', `Catalog-${version}-mac.dmg`],
		['Linux', 'x86_64', `Catalog-${version}-linux-x86_64.AppImage`]
	];
	return assets.map(([os, arch, file]) => `[<kbd>↓ ${os} (${arch})</kbd>](${base}/${file})`).join(' ');
}
