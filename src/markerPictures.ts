import type { MetadataCache, TFile } from 'obsidian';

/** Only resolve local files. A named field never falls back to an unrelated embed. */
export function markerPicture(
    cache: MetadataCache,
    note: TFile,
    property = '',
): TFile | null {
    const metadata = cache.getFileCache(note);
    const key = typeof property === 'string' ? property.trim() : '';
    const value: unknown = key
        ? metadata?.frontmatter?.[key]
        : metadata?.embeds?.map((embed) => embed.link);
    for (const raw of Array.isArray(value) ? value : [value]) {
        if (typeof raw !== 'string') continue;
        const link = raw
            .trim()
            .replace(/^!?\[\[(.*)\]\]$/, '$1')
            .replace(/^!?\[[^\]]*\]\((.*)\)$/, '$1')
            .split(/[|#]/)[0]
            .trim();
        if (!link || /^(?:[a-z]+:|\/\/)/i.test(link)) continue;
        const file = cache.getFirstLinkpathDest(link, note.path);
        if (file && /^(png|jpe?g|webp|gif|avif|bmp)$/i.test(file.extension))
            return file;
    }
    return null;
}
