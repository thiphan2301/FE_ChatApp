import type { AccountSettings, StatusOption, UserProfile } from '../types';
import { NO_STATUS_ID } from '../utils/helpers';

export const defaultProfile: UserProfile = {
    id: '',
    displayName: '',
    username: '',
    bio: '',
    statusId: NO_STATUS_ID,
};

export const statusOptions: StatusOption[] = [
    { id: NO_STATUS_ID, emoji: '', label: 'Không đặt trạng thái' },
    { id: 'slow-day', emoji: '🌿', label: 'Đang tận hưởng một ngày chậm' },
    { id: 'working', emoji: '💻', label: 'Đang tập trung làm việc' },
    { id: 'coffee', emoji: '☕', label: 'Đang uống cà phê' },
    { id: 'traveling', emoji: '✈️', label: 'Đang trên đường đi' },
    { id: 'resting', emoji: '🌙', label: 'Đang nghỉ ngơi' },
];

export const defaultSettings: AccountSettings = {
    desktopNotifications: false,
    messageSound: false,
    showActivityStatus: true,
    messagePermission: 'friends',
    blockedAccountCount: 0,
    activeDevices: [],
    theme: 'light',
};
