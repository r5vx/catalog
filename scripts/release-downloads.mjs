export function releaseDownloads({ owner, repo, tag, version, installerName }) {
	const base = `https://github.com/${owner}/${repo}/releases/download/${tag}`;
	const assets = [
		['Windows', 'x64', '0078D4', installerName],
		['macOS', 'Apple silicon', '595959', `Catalog-${version}-mac.dmg`],
		['Linux', 'x86_64', 'A51D2D', `Catalog-${version}-linux-x86_64.AppImage`]
	];
	return assets.map(([os, arch, color, file]) => {
		const badge = `https://img.shields.io/static/v1?label=${os}&message=${encodeURIComponent(arch)}&color=${color}&style=for-the-badge`;
		return `[![Download Catalog for ${os} (${arch})](${badge})](${base}/${file})`;
	}).join(' ');
}
