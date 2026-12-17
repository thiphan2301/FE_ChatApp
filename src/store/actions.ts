import { createAsyncThunk } from '@reduxjs/toolkit';
import { signOut } from '../services/accountService';

export const signOutUser = createAsyncThunk('session/signOut', async () => {
    await signOut();
});
