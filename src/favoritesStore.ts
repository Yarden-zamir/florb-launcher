import AsyncStorage from '@react-native-async-storage/async-storage';
import { CorruptFavoritesError, parseFavorites } from './apps';

const FAVORITES_KEY = 'quiet-launcher/favorites/v1';

export async function loadFavorites(): Promise<string[]> {
  try {
    return parseFavorites(await AsyncStorage.getItem(FAVORITES_KEY));
  } catch (error) {
    // A home screen must not crash-loop on bad stored data. Reset only this known case and
    // report it; storage failures still throw.
    if (error instanceof CorruptFavoritesError) {
      console.warn(`Resetting favorites: ${error.message}`);
      await AsyncStorage.removeItem(FAVORITES_KEY);
      return [];
    }
    throw error;
  }
}

export async function saveFavorites(
  favorites: ReadonlyArray<string>,
): Promise<void> {
  await AsyncStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
}
