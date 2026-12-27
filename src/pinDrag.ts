import { Notice, type App } from 'obsidian';
import type * as L from 'leaflet';
import type { MapContainer } from './mapContainer';
import type { FileMarker } from './fileMarker';
import { INLINE_LOCATION_WITHOUT_TAGS } from './regex';
import './pinDrag.css';
export class PinDrag {
    private bound = new WeakSet<HTMLElement>();
    private pinDrag: { cancel: () => void };
    constructor(
        private view: MapContainer,
        private app: () => App,
    ) {}
    cancel() {
        this.pinDrag?.cancel();
    }
    private canMovePreview(marker: FileMarker) {
        const pm = this.view.display.map.pm;
        return (
            this.view.state.dragPins &&
            this.view.state.editMode === true &&
            !this.view.state.lock &&
            marker?.layerType === 'fileMarker' &&
            !pm?.globalDrawModeEnabled?.() &&
            !pm?.globalRemovalModeEnabled?.() &&
            !pm?.globalCutModeEnabled?.() &&
            !pm?.globalEditModeEnabled?.()
        );
    }
    private async savePreviewPosition(marker: FileMarker, point: L.LatLng) {
        if (
            !this.canMovePreview(marker) ||
            !Number.isFinite(point.lat) ||
            !Number.isFinite(point.lng) ||
            Math.abs(point.lat) > 90 ||
            Math.abs(point.lng) > 180
        )
            return;
        const lat = +point.lat.toFixed(7),
            lng = +point.lng.toFixed(7);
        const guard = (valid: unknown) => {
            if (!valid || !this.canMovePreview(marker))
                throw new Error('Stale or unsupported location');
        };
        const unchanged = (a: string | number, b: string | number) =>
            String(a).trim() &&
            String(b).trim() &&
            Math.abs(+a - marker.location.lat) < 1e-8 &&
            Math.abs(+b - marker.location.lng) < 1e-8;
        if (marker.geolocationMatch?.groups) {
            const start = marker.fileLocation;
            const old = marker.geolocationMatch[0].match(
                INLINE_LOCATION_WITHOUT_TAGS,
            )?.[0];
            guard(old && Number.isInteger(start) && start >= 0);
            await this.app().vault.process(marker.file, (text) => {
                guard(text.slice(start, start + old.length) === old);
                return (
                    text.slice(0, start) +
                    old.slice(0, old.lastIndexOf('(geo:')) +
                    '(geo:' +
                    lat +
                    ',' +
                    lng +
                    ')' +
                    text.slice(start + old.length)
                );
            });
        } else {
            guard(marker.isFrontmatterMarker);
            const key = this.view.settings.frontMatterKey;
            await this.app().fileManager.processFrontMatter(
                marker.file,
                (data: Record<string, unknown>) => {
                    const value = data[key];
                    const pair =
                        typeof value === 'string' ? value.split(',') : value;
                    guard(
                        Array.isArray(pair) &&
                            pair.length === 2 &&
                            unchanged(pair[0], pair[1]),
                    );
                    data[key] =
                        typeof value === 'string'
                            ? lat + ',' + lng
                            : [lat, lng];
                },
            );
        }
    }
    bind(pin: HTMLElement, marker: FileMarker, closePreview?: () => void) {
        if (this.bound.has(pin)) return;
        this.bound.add(pin);
        const doc = pin.ownerDocument;
        const win = doc.defaultView;
        const map = this.view.display.map;
        const container = map.getContainer();
        const eligible = () =>
            this.canMovePreview(marker) &&
            (!closePreview ||
                pin.parentElement?.classList.contains('mv-active'));
        const hint = () => pin.classList.toggle('mv-grabbable', eligible());
        pin.addEventListener(closePreview ? 'mv-preview' : 'mouseenter', hint);
        pin.addEventListener(closePreview ? 'mv-blur' : 'mouseleave', () =>
            pin.classList.remove('mv-grabbable'),
        );
        pin.addEventListener(
            'pointerdown',
            (down) => {
                if (
                    !eligible() ||
                    this.pinDrag ||
                    down.button !== 0 ||
                    down.pointerType !== 'mouse' ||
                    down.ctrlKey ||
                    down.metaKey ||
                    down.shiftKey ||
                    down.altKey
                )
                    return;
                down.preventDefault();
                down.stopPropagation();
                const id = down.pointerId;
                const controller = new win.AbortController();
                const opts = { capture: true, signal: controller.signal };
                let ghost: HTMLElement,
                    finished = false;
                const suppress = () => {
                    const block = (event: MouseEvent) => {
                        doc.removeEventListener('click', block, true);
                        if (
                            container.contains(event.target as Node) &&
                            event.detail
                        ) {
                            event.preventDefault();
                            event.stopImmediatePropagation();
                        }
                    };
                    doc.addEventListener('click', block, true);
                    win.setTimeout(
                        () => doc.removeEventListener('click', block, true),
                        300,
                    );
                };
                const finish = (event: PointerEvent, commit = false) => {
                    if (finished) return;
                    finished = true;
                    controller.abort();
                    map.off('movestart zoomstart unload resize', cancel);
                    this.pinDrag = null;
                    if (pin.hasPointerCapture(id))
                        pin.releasePointerCapture(id);
                    if (!ghost && commit) return;
                    suppress();
                    ghost?.remove();
                    pin.classList.remove('mv-drag-origin');
                    container.classList.remove('mv-dragging-pin');
                    const valid =
                        commit &&
                        ghost &&
                        pin.isConnected &&
                        eligible() &&
                        this.view.display.map === map;

                    closePreview?.();
                    if (!valid) return;
                    const p = map.mouseEventToContainerPoint(event),
                        size = map.getSize();
                    if (p.x < 0 || p.y < 0 || p.x >= size.x || p.y >= size.y)
                        return;
                    const target = doc.elementFromPoint(
                        event.clientX,
                        event.clientY,
                    );
                    if (
                        !container.contains(target) ||
                        target.closest('.leaflet-control')
                    )
                        return;
                    const point = map.containerPointToLatLng(p).wrap();
                    this.savePreviewPosition(marker, point).catch((error) => {
                        console.warn('Map View: position not saved', error);
                        new Notice(
                            'Position not saved. Check the current location in the note.',
                        );
                    });
                };
                const cancel = () => finish(null);
                this.pinDrag = { cancel };
                const move = (event: PointerEvent) => {
                    if (event.pointerId !== id) return;
                    if (!eligible() || !pin.isConnected || !(event.buttons & 1))
                        return cancel();
                    if (!ghost) {
                        if (
                            Math.hypot(
                                event.clientX - down.clientX,
                                event.clientY - down.clientY,
                            ) < 5
                        )
                            return;
                        ghost = pin.cloneNode(true) as HTMLElement;
                        ghost.classList.add('mv-drag-ghost');
                        ghost.classList.remove('mv-ring-face');
                        ghost.style.setProperty('--rotation', '0rad');
                        ghost.classList.remove(
                            'leaflet-zoom-animated',
                            'leaflet-interactive',
                        );
                        ghost.removeAttribute('id');
                        ghost.setAttribute('aria-hidden', 'true');
                        ghost.style.left = '0';
                        ghost.style.top = '0';
                        const canvas = pin.querySelector('canvas');
                        if (canvas)
                            ghost
                                .querySelector('canvas')
                                .getContext('2d')
                                .drawImage(canvas, 0, 0);
                        container.appendChild(ghost);
                        pin.classList.add('mv-drag-origin');
                        container.classList.add('mv-dragging-pin');
                    }
                    const p = map.mouseEventToContainerPoint(event);
                    ghost.style.transform =
                        'translate3d(' + p.x + 'px,' + p.y + 'px,0)';
                    event.stopPropagation();
                };
                doc.addEventListener('pointermove', move, opts);
                doc.addEventListener(
                    'pointerup',
                    (e) => {
                        if (e.pointerId === id) finish(e, true);
                    },
                    opts,
                );
                doc.addEventListener('pointercancel', cancel, opts);
                doc.addEventListener(
                    'keydown',
                    (e) => {
                        if (e.key === 'Escape') cancel();
                    },
                    opts,
                );
                win.addEventListener('blur', cancel, opts);
                pin.addEventListener('lostpointercapture', cancel, opts);
                map.on('movestart zoomstart unload resize', cancel);
                try {
                    pin.setPointerCapture(id);
                } catch {
                    cancel();
                }
            },
            true,
        );
    }
}
