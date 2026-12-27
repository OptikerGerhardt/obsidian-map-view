import type * as L from 'leaflet';
import type { MapContainer } from './mapContainer';
import type { FileMarker } from './fileMarker';
import { mouseEventToOpenMode } from './utils';
import './radialClusters.css';
type Entry = {
    child: L.Marker;
    el: HTMLElement;
    angle: number;
    cx: number;
    cy: number;
};
export class RadialClusters {
    private pinRingCenter: HTMLElement;
    closePinRing: () => void;
    private resumePinRing: () => void;
    private markers = new WeakMap<L.Marker, FileMarker>();
    constructor(private view: MapContainer) {}
    register(layer: L.Marker, marker: FileMarker) {
        if (layer.options.icon && 'markerColor' in layer.options.icon.options)
            this.markers.set(layer, marker);
    }
    openPinRing(event: L.LeafletEvent) {
        const cluster = event.propagatedFrom as L.MarkerCluster;
        const center = cluster.getElement();
        if (cluster.getChildCount() > 48) return false;
        const children = cluster.getAllChildMarkers();
        if (
            !center ||
            !children.length ||
            children.some((child) => !this.markers.has(child))
        )
            return false;
        if (this.pinRingCenter === center && this.closePinRing) {
            this.resumePinRing?.();
            return true;
        }
        this.closePinRing?.();
        this.pinRingCenter = center;
        const map = this.view.display.map;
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
            if (removal !== undefined) return;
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
            selected?.el.firstElementChild.dispatchEvent(
                new doc.defaultView.Event('mv-blur'),
            );
            selected = entry;
            caption.hidden = !entry;
            if (!entry) return;
            entry.el.classList.add('mv-active');
            entry.el.firstElementChild.dispatchEvent(
                new doc.defaultView.Event('mv-preview'),
            );
            caption.textContent = this.markers.get(entry.child).name;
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
            if (!center.isConnected) return close();
            if (
                selected?.el.firstElementChild?.hasPointerCapture?.(e.pointerId)
            )
                return;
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
        const size = Math.max(12, width) / 34;
        ring.style.setProperty('--mv-face-size', String(size));
        ring.style.setProperty('--mv-face-offset', 25 * (size - 1) + 'px');
        children.forEach((child, i) => {
            const angle = start + (i * 2 * Math.PI) / count;
            const cx = originX + radius * Math.cos(angle);
            const cy = originY + radius * Math.sin(angle);
            const el = doc.createElement('div');
            const face = child.options.icon.createIcon();
            face.classList.add('mv-ring-face');
            el.appendChild(face);
            child.fire('mapview:preview', { element: face, close });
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
            name.textContent = this.markers.get(child).name;
            el.appendChild(name);
            el.setAttribute('aria-labelledby', name.id);
            el.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!selected) return;
                close();
                this.view.goToMarker(
                    this.markers.get(selected.child),
                    mouseEventToOpenMode(this.view.settings, e, 'openNote'),
                    true,
                );
            });
            ring.appendChild(el);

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
