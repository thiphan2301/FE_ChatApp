import React, { useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { UserAvatar } from '../common/UserAvatar';
import { useCurrentUser } from '../../hooks/useAsyncData';
import { useChatRealtime, useUnreadCounts } from '../../hooks/useChat';
import logo from '../../assets/logo.png';

const menuItems = [
    { id: 'chat', path: '/chat', label: 'Tin nhắn', iconClass: 'fa-regular fa-comment-dots' },
    { id: 'groups', path: '/group-chat', label: 'Nhóm chat', iconClass: 'fa-solid fa-people-group' },
    { id: 'search', path: '/search', label: 'Tìm kiếm', iconClass: 'fa-solid fa-magnifying-glass' },
    { id: 'contacts', path: '/contacts', label: 'Danh bạ', iconClass: 'fa-solid fa-user-group' },
];

const settingsItem = { id: 'settings', path: '/settings', label: 'Cài đặt', iconClass: 'fa-solid fa-sliders' };

const APP_NAME = 'ChatApp';
const PAGE_TITLES: Record<string, string> = {
    ...Object.fromEntries([...menuItems, settingsItem].map((item) => [item.path, item.label])),
    '/profile': 'Hồ sơ',
};

const usePageTitle = (pathname: string, unreadTotal: number) => {
    useEffect(() => {
        const initialTitle = document.title;
        return () => {
            document.title = initialTitle;
        };
    }, []);

    useEffect(() => {
        const pageTitle = PAGE_TITLES[pathname];
        const unreadPrefix = unreadTotal > 0 ? `(${unreadTotal}) ` : '';
        document.title = pageTitle ? `${unreadPrefix}${pageTitle} · ${APP_NAME}` : APP_NAME;
    }, [pathname, unreadTotal]);
};

export const Sidebar: React.FC = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const currentUser = useCurrentUser(location.pathname);
    const { total, groupTotal, directTotal } = useUnreadCounts();
    useChatRealtime();
    usePageTitle(location.pathname, total);

    const renderItem = (item: typeof settingsItem) => {
        const isActive = location.pathname === item.path;
        const badge = item.id === 'groups' ? groupTotal : item.id === 'chat' ? directTotal : 0;
        return (
            <button
                key={item.id}
                onClick={() => navigate(item.path)}
                title={item.label}
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex h-11 w-11 items-center justify-center rounded-xl text-base transition-all duration-200 cursor-pointer ${
                    isActive
                        ? 'bg-white/15 text-white'
                        : 'text-white/55 hover:bg-white/10 hover:text-white'
                }`}
            >
                <i className={item.iconClass} aria-hidden="true"></i>
                {badge > 0 && (
                    <span
                        aria-label={`${badge} tin nhắn chưa đọc`}
                        className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-white px-1 text-[10px] font-bold text-forest"
                    >
                        {badge > 99 ? '99+' : badge}
                    </span>
                )}
            </button>
        );
    };

    return (
        <aside aria-label="Thanh bên" className="ui-isolated flex h-full w-[84px] shrink-0 flex-col items-center justify-between rounded-[28px] bg-forest py-7 text-white">
            <div className="flex flex-col items-center gap-8">
                <button
                    type="button"
                    onClick={() => navigate('/chat')}
                    aria-label="ChatApp - Tin nhắn"
                    className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-xl bg-white shadow-sm"
                >
                    <img
                        src={logo}
                        alt=""
                        className="h-full w-full object-contain"
                    />
                </button>

                <nav aria-label="Điều hướng chính" className="flex flex-col gap-3">
                    {menuItems.map(renderItem)}
                </nav>
            </div>

            <div className="flex flex-col items-center gap-4">
                {renderItem(settingsItem)}
                <button
                    onClick={() => navigate('/profile')}
                    aria-label="Hồ sơ của bạn"
                    title="Hồ sơ"
                    className="rounded-full transition hover:opacity-90 cursor-pointer"
                >
                    <UserAvatar
                        name={currentUser?.displayName ?? ''}
                        imageUrl={currentUser?.avatarUrl}
                        size="sm"
                    />
                </button>
            </div>
        </aside>
    );
};