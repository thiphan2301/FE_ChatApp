import { configureStore } from '@reduxjs/toolkit';
import chatReducer from './slices/chatSlice';
import directChatReducer from './slices/directChatSlice';
import profileReducer from './slices/profileSlice';
import settingsReducer from './slices/settingsSlice';

export const store = configureStore({
    reducer: {
        chat: chatReducer,
        directChat: directChatReducer,
        profile: profileReducer,
        settings: settingsReducer,
    },
    devTools: import.meta.env.DEV ? { name: 'ChatApp' } : false,
});

export type AppStore = typeof store;
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
