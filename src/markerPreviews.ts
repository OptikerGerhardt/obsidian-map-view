import { Notice, type App, type TFile } from 'obsidian';
import type * as L from 'leaflet';
import type { Polygon, MultiPolygon } from 'geojson';
import type { MapContainer } from './mapContainer';
import type MapViewPlugin from './main';
import type { FileMarker } from './fileMarker';
import type { GeoJsonLayer } from './geojsonLayer';
import { INLINE_LOCATION_WITHOUT_TAGS } from './regex';
import { markerPicture } from './markerPictures';
import { mouseEventToOpenMode } from './utils';

type PreviewMarker = L.Marker & {
    previewName: string;
    openPreviewNote: (event: MouseEvent) => void;
    renderPreviewPin: (element: HTMLElement, inRing: boolean) => void;
};
type Entry = {
    child: PreviewMarker;
    el: HTMLElement;
    angle: number;
    cx: number;
    cy: number;
};
type Job = {
    key: string;
    file: TFile;
    pin: HTMLElement;
    requested?: boolean;
    promise?: Promise<HTMLCanvasElement>;
    resolve?: (canvas: HTMLCanvasElement) => void;
};

export class MarkerPreviews {
    private pinRingCenter: HTMLElement;
    private closePinRing: () => void;
    private resumePinRing: () => void;
    private pinDrag: { cancel: () => void };
    private pinImages = {
        ready: new Map<string, HTMLCanvasElement>(),
        pending: new Map<string, Job>(),
        queue: [] as Job[],
        busy: 0,
    };
    private pinShapes = new WeakMap<object, string>();
    constructor(
        private view: MapContainer,
        private app: App,
        private plugin: MapViewPlugin,
    ) {}
    private get display() {
        return this.view.display;
    }
    private get settings() {
        return this.view.settings;
    }
    private get state() {
        return this.view.state;
    }
    dispose() {
        this.pinDrag?.cancel();
        this.closePinRing?.();
        this.pinImages.ready.clear();
    }

    attach(layer: L.Marker, marker: FileMarker) {
        const state = this.state;
        if (
            !layer.options.icon ||
            !('markerColor' in layer.options.icon.options)
        )
            return false;
        const area = marker.opacity === 0;
        if (area && !state.areaPreviews) return false;
        const custom = !!(
            area ||
            state.pictureInMarker ||
            state.plainMarkerNames ||
            state.dragPins
        );
        if (!custom && !state.radialClusters) return false;
        const entry = layer as PreviewMarker;
        entry.previewName = marker.name;
        entry.openPreviewNote = (event) =>
            this.view.goToMarker(
                marker,
                mouseEventToOpenMode(this.settings, event, 'openNote'),
                true,
            );
        entry.renderPreviewPin = (pin, inRing) => {
            if (
                !pin ||
                pin.querySelector('.mv-pin-body') ||
                pin.tagName === 'IMG'
            )
                return;
            const doc = pin.ownerDocument;
            const body = doc.createElement('div'),
                head = doc.createElement('div');
            body.className = 'mv-pin-body';
            head.className = 'mv-pin-head';
            const colors: Record<string, string> = {
                blue: '#3576b4',
                'blue-dark': '#296376',
                green: '#248358',
                'green-dark': '#287a65',
                'orange-dark': '#bf5937',
                violet: '#90449c',
                orange: '#db831f',
                purple: '#643b88',
                red: '#a23337',
            };
            const color =
                (layer.options.icon.options as { markerColor?: string })
                    .markerColor || 'blue';
            body.style.setProperty(
                '--pin-color',
                colors[color] ??
                    (CSS.supports('color', color) ? color : colors.blue),
            );
            pin.classList.add('mv-cover-pin');
            if (area && !inRing) {
                pin.classList.add('mv-area-pin');
                const target = doc.createElement('span');
                target.className = 'mv-area-target';
                pin.replaceChildren(target);
            } else if (area) pin.replaceChildren();
            else while (pin.firstChild) head.appendChild(pin.firstChild);
            body.appendChild(head);
            pin.appendChild(body);
            if (area) this.prepareAreaShape(pin, head, marker, inRing);
            if (!area && !inRing && state.plainMarkerNames) {
                const title = doc.createElement('span');
                title.className = 'mv-pin-title';
                title.textContent = marker.name;
                pin.appendChild(title);
            }
            if (state.dragPins) this.bindPreviewDrag(pin, marker, inRing);
            if (state.pictureInMarker) {
                const picture = markerPicture(
                    this.app.metadataCache,
                    marker.file,
                    state.pictureProperty,
                );
                if (picture) this.preparePinCover(pin, head, picture, inRing);
            }
        };
        if (area) layer.setOpacity(1);
        layer.on('add', () => {
            const pin = layer.getElement();
            if (custom) entry.renderPreviewPin(pin, false);

            if (area) {
                const shadow = (layer as L.Marker & { _shadow?: HTMLElement })
                    ._shadow;
                if (shadow) shadow.style.display = 'none';
            }
        });
        return custom;
    }
    private preparePinCover(
        pin: HTMLElement,
        head: HTMLElement,
        file: TFile,
        inRing: boolean,
    ) {
        const cache = this.pinImages;
        const doc = pin.ownerDocument;
        const key = file.path + ':' + file.stat.mtime;
        let visible = false,
            release: ReturnType<typeof setTimeout>;
        const reveal = () => {
            if (visible && pin.isConnected) head.classList?.add('mv-picture');
        };
        const show = (source: HTMLCanvasElement) => {
            if (
                !visible ||
                !pin.isConnected ||
                !source ||
                head.querySelector('.mv-pin-cover')
            )
                return;
            const canvas = doc.createElement('canvas');
            canvas.width = canvas.height = source.width;
            canvas.className = 'mv-pin-cover';
            canvas.getContext('2d').drawImage(source, 0, 0);
            head.appendChild(canvas);
        };
        const pump = () => {
            while (cache.busy < 2 && cache.queue.length) {
                const job = cache.queue.shift();
                if (!job.pin.isConnected && !job.requested) {
                    cache.pending.delete(job.key);
                    job.resolve(null);
                    continue;
                }
                cache.busy++;
                const image = doc.createElement('img');
                image.decoding = 'async';
                image.src = this.app.vault.getResourcePath(job.file);
                image
                    .decode()
                    .then(() => {
                        const thumb = doc.createElement('canvas');
                        thumb.width = thumb.height = 256;
                        const side = Math.min(
                            image.naturalWidth,
                            image.naturalHeight,
                        );
                        const ctx = thumb.getContext('2d');
                        ctx.imageSmoothingQuality = 'high';
                        ctx.drawImage(
                            image,
                            (image.naturalWidth - side) / 2,
                            (image.naturalHeight - side) / 2,
                            side,
                            side,
                            0,
                            0,
                            256,
                            256,
                        );
                        cache.ready.set(job.key, thumb);
                        if (cache.ready.size > 24)
                            cache.ready.delete(cache.ready.keys().next().value);
                        job.resolve(thumb);
                    })
                    .catch(() => job.resolve(null))
                    .finally(() => {
                        cache.busy--;
                        cache.pending.delete(job.key);
                        pump();
                    });
            }
        };
        let waiting = false;
        const request = (active: boolean) => {
            if (active) {
                visible = true;
                clearTimeout(release);
                reveal();
            }
            if (!pin.isConnected || head.querySelector('.mv-pin-cover')) return;
            const hit = cache.ready.get(key);
            if (hit) return show(hit);
            let job = cache.pending.get(key);
            if (!job) {
                if (!active && cache.queue.length >= 4) return;
                job = { key, file, pin };
                job.promise = new Promise((resolve) => (job.resolve = resolve));
                cache.pending.set(key, job);
                cache.queue.push(job);
            }
            if (active) {
                job.requested = true;
                const i = cache.queue.indexOf(job);
                if (i > 0) cache.queue.unshift(...cache.queue.splice(i, 1));
            }
            if (!waiting) {
                waiting = true;
                job.promise.then((source) => {
                    waiting = false;
                    if (!source && visible)
                        head.classList?.remove('mv-picture');
                    if (active || job.requested) show(source);
                });
            }
            pump();
        };
        pin.addEventListener(inRing ? 'mv-preview' : 'mouseenter', () =>
            request(true),
        );
        pin.addEventListener(inRing ? 'mv-blur' : 'mouseleave', () => {
            visible = false;
            head.classList?.remove('mv-picture');
            release = setTimeout(() => {
                if (!visible) head.querySelector('.mv-pin-cover')?.remove();
            }, 240);
        });
        if (inRing)
            pin.addEventListener('mv-warm', () => request(false), {
                once: true,
            });
    }
    private prepareAreaShape(
        pin: HTMLElement,
        head: HTMLElement,
        marker: FileMarker,
        inRing: boolean,
    ) {
        const cache = this.pinShapes;
        const doc = pin.ownerDocument;
        const render = () => {
            if (!pin.isConnected || head.querySelector('.mv-outline')) return;
            let geometry: Polygon | MultiPolygon;
            for (const layer of this.plugin.layerCache.getLayersByFile(
                marker.file.path,
            )) {
                const data = (layer as GeoJsonLayer).geojson;
                if (!data) continue;
                const shapes =
                    data.type === 'FeatureCollection'
                        ? data.features.map((f) => f.geometry)
                        : [data.type === 'Feature' ? data.geometry : data];
                geometry = shapes.find(
                    (g): g is Polygon | MultiPolygon =>
                        g?.type === 'Polygon' || g?.type === 'MultiPolygon',
                );
                if (geometry) break;
            }
            if (!geometry) {
                if (!head.firstChild) head.textContent = '•';
                return;
            }
            let d = cache.get(geometry);
            if (!d) {
                const rings =
                    geometry.type === 'Polygon'
                        ? geometry.coordinates
                        : geometry.coordinates.flat();
                let w = Infinity,
                    e = -Infinity,
                    s = Infinity,
                    n = -Infinity;
                for (const ring of rings)
                    for (const [x, y] of ring) {
                        w = Math.min(w, x);
                        e = Math.max(e, x);
                        s = Math.min(s, y);
                        n = Math.max(n, y);
                    }
                const ratio = Math.cos(((s + n) * Math.PI) / 360);
                const scale = 90 / Math.max((e - w) * ratio, n - s);
                if (!(scale > 0 && Number.isFinite(scale))) return;
                d = '';
                for (const ring of rings) {
                    let last = '',
                        part = '',
                        count = 0;
                    for (const [x, y] of ring) {
                        const point =
                            Math.round(
                                100 + (x - (w + e) / 2) * ratio * scale * 2,
                            ) +
                            ',' +
                            Math.round(100 - (y - (s + n) / 2) * scale * 2);
                        if (point === last) continue;
                        part += (count++ ? 'L' : 'M') + point;
                        last = point;
                    }
                    if (count >= 3) d += part + 'Z';
                }
                if (!d) return;
                cache.set(geometry, d);
            }
            const svg = doc.createElementNS(
                'http://www.w3.org/2000/svg',
                'svg',
            );
            svg.setAttribute('viewBox', '0 0 200 200');
            svg.setAttribute('class', 'mv-outline');
            const path = doc.createElementNS(
                'http://www.w3.org/2000/svg',
                'path',
            );
            path.setAttribute('fill', 'white');
            path.setAttribute('fill-rule', 'evenodd');
            path.setAttribute('d', d);
            svg.appendChild(path);
            if (head.firstChild?.nodeType === 3) head.firstChild.remove();
            head.prepend(svg);
        };
        pin.addEventListener(inRing ? 'mv-preview' : 'mouseenter', render);
        const win = doc.defaultView;
        if (win.requestIdleCallback) win.requestIdleCallback(render);
        else win.setTimeout(render, 40);
    }
    private canMovePreview(marker: FileMarker) {
        const pm = this.display.map.pm;
        return (
            this.state.dragPins &&
            this.state.editMode === true &&
            !this.state.lock &&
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
            await this.app.vault.process(marker.file, (text) => {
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
            const key = this.settings.frontMatterKey;
            await this.app.fileManager.processFrontMatter(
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
    private bindPreviewDrag(
        pin: HTMLElement,
        marker: FileMarker,
        inRing: boolean,
    ) {
        const doc = pin.ownerDocument;
        const win = doc.defaultView;
        const map = this.display.map;
        const container = map.getContainer();
        const eligible = () =>
            this.canMovePreview(marker) &&
            (!inRing || pin.classList.contains('mv-active'));
        const hint = () => pin.classList.toggle('mv-grabbable', eligible());
        pin.addEventListener(inRing ? 'mv-preview' : 'mouseenter', hint);
        pin.addEventListener(inRing ? 'mv-blur' : 'mouseleave', () =>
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
                    down.altKey ||
                    (pin.classList.contains('mv-cover-pin') &&
                        !(down.target as Element).closest(
                            '.mv-pin-body,.mv-area-target',
                        ))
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
                        this.display.map === map;
                    if (inRing) this.closePinRing?.();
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
                        ghost = doc.createElement('div');
                        ghost.className = 'mv-cover-pin mv-drag-ghost';
                        const body = pin.querySelector('.mv-pin-body');
                        ghost.appendChild(body.cloneNode(true));
                        const image = body.querySelector('canvas');
                        if (image)
                            ghost
                                .querySelector('canvas')
                                .getContext('2d')
                                .drawImage(image, 0, 0);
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
    openPinRing(event: L.LeafletEvent) {
        if (this.pinDrag) return true;
        const cluster = event.propagatedFrom as L.MarkerCluster;
        const center = cluster.getElement();
        if (cluster.getChildCount() > 48) return false;
        const children = cluster.getAllChildMarkers() as PreviewMarker[];
        if (
            !center ||
            !children.length ||
            children.some((child) => !child.renderPreviewPin)
        )
            return false;
        if (this.pinRingCenter === center && this.closePinRing) {
            this.resumePinRing?.();
            return true;
        }
        this.closePinRing?.();
        this.pinRingCenter = center;
        const map = this.display.map;
        const container = map.getContainer();
        const doc = container.ownerDocument;
        const box = container.getBoundingClientRect();
        const anchor = center.getBoundingClientRect();
        const x = anchor.left + anchor.width / 2;
        const y = anchor.top + anchor.height / 2;
        const radius =
            (((center.firstElementChild as HTMLElement)?.offsetWidth || 30) *
                0.68) /
            2;
        const originX = x - box.left - (container.clientLeft || 0);
        const originY = y - box.top - (container.clientTop || 0);
        const ring = doc.createElement('div');
        ring.className = 'mv-pin-ring';
        ring.style.setProperty('--cx', originX + 'px');
        ring.style.setProperty('--cy', originY + 'px');
        ring.addEventListener('click', (e) => e.stopPropagation());
        container.appendChild(ring);
        center.classList.add('mv-ring-center');
        const entries: Entry[] = [];
        const observer = new doc.defaultView.MutationObserver(() => {
            if (!center.isConnected || !ring.isConnected) close();
        });
        observer.observe(container, { childList: true, subtree: true });
        const caption = doc.createElement('div');
        caption.className = 'mv-ring-caption';
        ring.appendChild(caption);
        let selected: Entry = null;
        let timer: ReturnType<typeof setTimeout>,
            removal: ReturnType<typeof setTimeout>;
        const resume = () => {
            clearTimeout(timer);
            timer = undefined;
            if (removal === undefined) return;
            clearTimeout(removal);
            removal = undefined;
            ring.classList.remove('mv-ring-leaving');
            center.classList.add('mv-ring-center');
        };
        const leave = () => {
            timer = undefined;
            if (this.pinDrag || removal !== undefined) return;
            if (
                doc.defaultView.matchMedia?.('(prefers-reduced-motion: reduce)')
                    .matches
            )
                return close();
            ring.classList.add('mv-ring-leaving');
            center.classList.remove('mv-ring-center');
            removal = setTimeout(close, 175);
        };
        const close = () => {
            clearTimeout(timer);
            clearTimeout(removal);
            this.resumePinRing = null;
            observer.disconnect();
            ring.remove();
            center.classList.remove('mv-ring-center');
            doc.removeEventListener('pointermove', move, true);
            doc.removeEventListener('keydown', key);
            doc.defaultView.removeEventListener('blur', close);
            map.off('movestart zoomstart resize unload click', close);
            this.closePinRing = null;
            this.pinRingCenter = null;
        };
        const key = (e: KeyboardEvent) => {
            if (e.key === 'Escape') close();
        };
        const activate = (entry: Entry) => {
            if (selected === entry) return;
            selected?.el.classList.remove('mv-active');
            selected?.el.dispatchEvent(new doc.defaultView.Event('mv-blur'));
            selected = entry;
            caption.hidden = !entry;
            if (!entry) return;
            entry.el.classList.add('mv-active');
            entry.el.dispatchEvent(new doc.defaultView.Event('mv-preview'));
            caption.textContent = entry.child.previewName;
            const margin = 5;
            const top = entry.cy - 46 - caption.offsetHeight;
            const below = entry.cy + 46;
            const preferBelow =
                entry.cy > originY &&
                below + caption.offsetHeight < box.height - margin;
            caption.style.top =
                (preferBelow || top < margin ? below : top) + 'px';
            caption.style.left =
                Math.max(
                    margin,
                    Math.min(
                        box.width - caption.offsetWidth - margin,
                        entry.cx - caption.offsetWidth / 2,
                    ),
                ) + 'px';
        };
        // The entire original cluster stays neutral while the circles shrink.
        const neutral = Math.max(anchor.width, anchor.height) / 2 + 1;
        const hit = (dx: number, dy: number, distance: number) => {
            if (distance <= neutral) return null;
            const angle = Math.atan2(dy, dx);
            const index = Math.round(((angle - start) * count) / (2 * Math.PI));
            const candidate = entries[(index + count) % count];
            // Only an already selected pin can keep its expanded head interactive.
            if (distance > headDistance + headRadius) {
                return selected &&
                    Math.hypot(
                        dx - (selected.cx - originX),
                        dy - (selected.cy - originY),
                    ) <= 40
                    ? selected
                    : null;
            }
            // Tangents from the cluster centre to the unexpanded head.
            // Stop at the far intersection of the pointer ray with the circle.
            const delta = angle - candidate.angle;
            const along = headDistance * Math.cos(delta);
            const across = headDistance * Math.sin(delta);
            const square = headRadius * headRadius - across * across;
            if (along <= 0 || square < 0) return null;
            if (distance > along + Math.sqrt(square) && candidate !== selected)
                return null;
            return candidate;
        };
        const move = (e: PointerEvent) => {
            if (this.pinDrag) return;
            if (!center.isConnected) return close();
            const dx = e.clientX - x,
                dy = e.clientY - y;
            const distance = Math.hypot(dx, dy);
            if (
                distance > radius + 100 ||
                !container.contains(e.target as Node) ||
                (distance > radius + 45 && !ring.contains(e.target as Node))
            ) {
                activate(null);
                if (removal === undefined) timer ??= setTimeout(leave, 75);
                return;
            }
            resume();
            activate(hit(dx, dy, distance));
        };
        const count = children.length;
        const start = count === 2 ? 0 : -Math.PI / 2;
        const width = Math.min(
            34,
            2 * (radius + 25) * Math.sin(Math.PI / count) - 1,
        );
        const headDistance = radius + 25;
        const headRadius = Math.min(
            Math.max(12, width) / 2,
            headDistance * Math.sin((0.48 * 2 * Math.PI) / count),
        );
        ring.style.setProperty('--pin-width', Math.max(12, width) + 'px');
        children.forEach((child, i) => {
            const angle = start + (i * 2 * Math.PI) / count;
            const cx = originX + radius * Math.cos(angle);
            const cy = originY + radius * Math.sin(angle);
            const el = child.options.icon.createIcon();
            child.renderPreviewPin(el, true);
            el.classList.add('mv-ring-item');
            el.style.setProperty('--rotation', angle + Math.PI / 2 + 'rad');
            el.style.left = cx + 'px';
            el.style.top = cy + 'px';
            el.removeAttribute?.('title');
            el.removeAttribute?.('aria-label');
            const name = doc.createElement('span');
            name.hidden = true;
            name.id =
                'mv-name-' + i + '-' + Math.random().toString(36).slice(2);
            name.textContent = child.previewName;
            el.appendChild(name);
            el.setAttribute('aria-labelledby', name.id);
            el.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!selected) return;
                close();
                selected.child.openPreviewNote(e);
            });
            ring.appendChild(el);
            if (i < 4) el.dispatchEvent(new doc.defaultView.Event('mv-warm'));
            entries.push({
                child,
                el,
                angle,
                cx: cx + 58 * Math.cos(angle),
                cy: cy + 58 * Math.sin(angle),
            });
        });
        this.resumePinRing = resume;
        this.closePinRing = close;
        doc.addEventListener('pointermove', move, true);
        doc.addEventListener('keydown', key);
        doc.defaultView.addEventListener('blur', close);
        map.on('movestart zoomstart resize unload click', close);
        activate(null);
        caption.hidden = true;
        return true;
    }
}
