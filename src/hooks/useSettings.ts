import { useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { fetchSettings } from '../store/slices/settingsSlice';

export const useSettings = () => {
    const dispatch = useAppDispatch();
    const settingsState = useAppSelector((state) => state.settings);

    useEffect(() => {
        if (settingsState.status === 'idle') void dispatch(fetchSettings());
    }, [settingsState.status, dispatch]);

    return { ...settingsState, retry: () => void dispatch(fetchSettings()) };
};
