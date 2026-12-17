import { useEffect } from 'react';
import type { RefObject } from 'react';

export const useClickOutside = (
    ref: RefObject<HTMLElement | null>,
    onOutside: () => void,
    active: boolean,
) => {
    useEffect(() => {
        if (!active) return;

        const handlePointerDown = (event: MouseEvent) => {
            if (ref.current && !ref.current.contains(event.target as Node)) onOutside();
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onOutside();
        };

        document.addEventListener('mousedown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [ref, onOutside, active]);
};
