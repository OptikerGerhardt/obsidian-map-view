import type { PathOptions } from 'leaflet';
/** Only accept paint values, never arbitrary Leaflet options or remote paint servers. */
export function featureStyles(
    props: Record<string, unknown> = {},
): PathOptions {
    const style: PathOptions = {};
    if (!props) return style;
    const color = (x: unknown): x is string =>
        typeof x === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(x);
    if (color(props.stroke)) style.color = props.stroke;
    if (color(props.fill)) {
        style.fillColor = props.fill;
        style.fill = true;
    }
    const dash = props['stroke-dasharray'];
    if (typeof dash === 'string' && /^\d+(?:[ ,]+\d+)*$/.test(dash))
        style.dashArray = dash;
    for (const [key, field, max] of [
        ['fill-opacity', 'fillOpacity', 1],
        ['stroke-opacity', 'opacity', 1],
        ['stroke-width', 'weight', 32],
    ] as const) {
        const v = props[key];
        if (typeof v === 'number' && v >= 0 && v <= max) style[field] = v;
    }
    return style;
}
