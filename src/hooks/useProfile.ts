import { useEffect } from 'react';
import { wsService } from '../services/websocketService';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { fetchProfile } from '../store/slices/profileSlice';

export const useProfile = () => {
    const dispatch = useAppDispatch();
    const profileState = useAppSelector((state) => state.profile);
    const username = wsService.getSession()?.username;
    const loadedUserId = profileState.profile?.id;

    useEffect(() => {
        if (!username) return;
        const needsLoad =
            profileState.status === 'idle' || (profileState.status === 'succeeded' && loadedUserId !== username);
        if (needsLoad) void dispatch(fetchProfile());
    }, [username, loadedUserId, profileState.status, dispatch]);

    return { ...profileState, retry: () => void dispatch(fetchProfile()) };
};
