import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AppState,
  BackHandler,
  DeviceEventEmitter,
  FlatList,
  Image,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  useColorScheme,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import {
  SafeAreaProvider,
  initialWindowMetrics,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {
  favoriteApps,
  filterApps,
  toggleFavorite,
  type LauncherApp,
} from './src/apps';
import { loadFavorites, saveFavorites } from './src/favoritesStore';
import {
  isDefaultHome,
  launchApp,
  loadApps,
  openHomeSettings,
  requestDefaultHome,
  watchAppChanges,
} from './src/launcher';
import { SITE_PAGES } from './src/sitePages';
import { SitePageView, type SitePageHandle } from './src/SitePageView';

/** Sent by MainActivity when the Home button opens the launcher. */
const HOME_PRESSED = 'quietLauncherHomePressed';

type Palette = {
  background: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  onAccent: string;
};

const LIGHT: Palette = {
  background: '#f4f2ee',
  surface: '#e8e5df',
  text: '#1f1e1c',
  muted: '#6f6b64',
  accent: '#3f5f56',
  onAccent: '#ffffff',
};

const DARK: Palette = {
  background: '#141413',
  surface: '#22221f',
  text: '#ecebe7',
  muted: '#9a968e',
  accent: '#8fb8aa',
  onAccent: '#10201b',
};

type AppsState =
  | { kind: 'loading' }
  | { kind: 'ready'; apps: LauncherApp[] }
  | { kind: 'error'; message: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function useClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function HomeScreen() {
  const palette = useColorScheme() === 'dark' ? DARK : LIGHT;
  const insets = useSafeAreaInsets();
  const now = useClock();

  const [appsState, setAppsState] = useState<AppsState>({ kind: 'loading' });
  // `null` until loaded, so the persist effect never overwrites stored favorites with [].
  const [favorites, setFavorites] = useState<string[] | null>(null);
  const [query, setQuery] = useState('');
  const [isHome, setIsHome] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshApps = useCallback(() => {
    loadApps()
      .then(apps => setAppsState({ kind: 'ready', apps }))
      .catch(error =>
        setAppsState({ kind: 'error', message: errorMessage(error) }),
      );
  }, []);

  const refreshHomeStatus = useCallback(() => {
    isDefaultHome()
      .then(setIsHome)
      .catch(() => setIsHome(null));
  }, []);

  useEffect(() => {
    refreshApps();
    refreshHomeStatus();
    loadFavorites()
      .then(setFavorites)
      .catch(error => {
        setFavorites([]);
        setNotice(`Could not load favorites: ${errorMessage(error)}`);
      });

    const unwatch = watchAppChanges(refreshApps);
    const appStateSub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refreshApps();
        refreshHomeStatus();
      }
    });
    return () => {
      unwatch();
      appStateSub.remove();
    };
  }, [refreshApps, refreshHomeStatus]);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener(HOME_PRESSED, () =>
      setQuery(''),
    );
    return () => sub.remove();
  }, []);

  // On the home screen, Back clears the search instead of leaving.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (query !== '') {
        setQuery('');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [query]);

  useEffect(() => {
    if (favorites === null) {
      return;
    }
    saveFavorites(favorites).catch(error =>
      setNotice(`Could not save favorites: ${errorMessage(error)}`),
    );
  }, [favorites]);

  const onToggleFavorite = useCallback((packageName: string) => {
    setFavorites(current =>
      current === null ? current : toggleFavorite(current, packageName),
    );
  }, []);

  const onLaunch = useCallback((packageName: string) => {
    setQuery('');
    launchApp(packageName);
  }, []);

  const apps = useMemo(
    () => (appsState.kind === 'ready' ? appsState.apps : []),
    [appsState],
  );
  const visibleApps = useMemo(() => filterApps(apps, query), [apps, query]);
  const favoriteList = useMemo(
    () => favoriteApps(apps, favorites ?? []),
    [apps, favorites],
  );
  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  const styles = useMemo(() => makeStyles(palette), [palette]);

  return (
    <View
      style={[
        styles.root,
        { paddingTop: insets.top, paddingBottom: insets.bottom },
      ]}
    >
      <View style={styles.header}>
        <Text style={styles.clock}>
          {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </Text>
        <Text style={styles.date}>
          {now.toLocaleDateString([], {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
          })}
        </Text>
      </View>

      <View style={styles.homeBar}>
        {isHome === false && (
          <Pressable
            accessibilityRole="button"
            style={[styles.pill, styles.pillPrimary]}
            onPress={() => {
              requestDefaultHome().catch(error =>
                setNotice(errorMessage(error)),
              );
            }}
          >
            <Text style={styles.pillPrimaryText}>
              Make Quiet Launcher my Home
            </Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Opens Android Home app settings, where you can pick your original launcher"
          style={styles.pill}
          onPress={() => {
            openHomeSettings().catch(error => setNotice(errorMessage(error)));
          }}
        >
          <Text style={styles.pillText}>
            {isHome ? 'Switch back to original launcher' : 'Home app settings'}
          </Text>
        </Pressable>
      </View>

      {notice !== null && (
        <Pressable onPress={() => setNotice(null)} style={styles.notice}>
          <Text style={styles.noticeText}>{notice} (tap to dismiss)</Text>
        </Pressable>
      )}

      {favoriteList.length > 0 && (
        <View style={styles.favorites}>
          {favoriteList.map(app => (
            <Pressable
              key={app.packageName}
              accessibilityRole="button"
              accessibilityLabel={`Open ${app.label}`}
              style={styles.favorite}
              onPress={() => onLaunch(app.packageName)}
              onLongPress={() => onToggleFavorite(app.packageName)}
            >
              <AppIcon uri={app.icon} size={48} palette={palette} />
              <Text style={styles.favoriteLabel} numberOfLines={1}>
                {app.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      <TextInput
        style={styles.search}
        value={query}
        onChangeText={setQuery}
        placeholder="Search apps"
        placeholderTextColor={palette.muted}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="go"
        onSubmitEditing={() => {
          const first = visibleApps[0];
          if (first) {
            onLaunch(first.packageName);
          }
        }}
      />

      {appsState.kind === 'error' ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>
            Could not load apps: {appsState.message}
          </Text>
          <Pressable style={styles.pill} onPress={refreshApps}>
            <Text style={styles.pillText}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={visibleApps}
          keyExtractor={app => app.packageName}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={20}
          ListEmptyComponent={
            <Text style={[styles.emptyText, styles.empty]}>
              {appsState.kind === 'loading' ? 'Loading apps…' : 'No apps match'}
            </Text>
          }
          renderItem={({ item }) => {
            const isFavorite = favoriteSet.has(item.packageName);
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${item.label}`}
                style={styles.row}
                onPress={() => onLaunch(item.packageName)}
                onLongPress={() => onToggleFavorite(item.packageName)}
              >
                <AppIcon uri={item.icon} size={40} palette={palette} />
                <Text style={styles.rowLabel} numberOfLines={1}>
                  {item.label}
                </Text>
                <Pressable
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isFavorite
                      ? `Remove ${item.label} from favorites`
                      : `Add ${item.label} to favorites`
                  }
                  onPress={() => onToggleFavorite(item.packageName)}
                >
                  <Text style={[styles.star, isFavorite && styles.starOn]}>
                    {isFavorite ? '★' : '☆'}
                  </Text>
                </Pressable>
              </Pressable>
            );
          }}
        />
      )}
    </View>
  );
}

function AppIcon({
  uri,
  size,
  palette,
}: {
  uri: string;
  size: number;
  palette: Palette;
}) {
  const box = { width: size, height: size, borderRadius: size / 4 };
  return uri === '' ? (
    <View style={[box, { backgroundColor: palette.surface }]} />
  ) : (
    <Image source={{ uri }} style={box} />
  );
}

function makeStyles(p: Palette) {
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: p.background, paddingHorizontal: 20 },
    header: { marginTop: 32, marginBottom: 16 },
    clock: { color: p.text, fontSize: 56, fontWeight: '200', letterSpacing: 1 },
    date: { color: p.muted, fontSize: 16, marginTop: 2 },
    homeBar: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 16,
    },
    pill: {
      backgroundColor: p.surface,
      borderRadius: 999,
      paddingHorizontal: 14,
      paddingVertical: 8,
    },
    pillText: { color: p.text, fontSize: 14 },
    pillPrimary: { backgroundColor: p.accent },
    pillPrimaryText: { color: p.onAccent, fontSize: 14, fontWeight: '600' },
    notice: {
      backgroundColor: p.surface,
      borderRadius: 12,
      padding: 12,
      marginBottom: 12,
    },
    noticeText: { color: p.text },
    favorites: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      marginBottom: 16,
      gap: 4,
    },
    favorite: { width: 72, alignItems: 'center', paddingVertical: 6 },
    favoriteLabel: { color: p.text, fontSize: 12, marginTop: 6, maxWidth: 68 },
    search: {
      backgroundColor: p.surface,
      color: p.text,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 10,
      fontSize: 16,
      marginBottom: 8,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 10,
      gap: 14,
    },
    rowLabel: { flex: 1, color: p.text, fontSize: 17 },
    star: { color: p.muted, fontSize: 22 },
    starOn: { color: p.accent },
    empty: { alignItems: 'flex-start', gap: 12, paddingVertical: 24 },
    emptyText: { color: p.muted, fontSize: 15 },
  });
}

/**
 * Site pages sit to the left of Home, like a feed page: swipe right on Home to open them.
 * Home and Back always lead back to Home.
 */
function Launcher() {
  const dark = useColorScheme() === 'dark';
  const { width } = useWindowDimensions();
  const pager = useRef<ScrollViewInstance>(null);
  const sitePages = useRef(new Map<string, SitePageHandle>());
  const homeIndex = SITE_PAGES.length;
  const [pageIndex, setPageIndex] = useState(homeIndex);

  const showPage = useCallback(
    (index: number, animated = true) => {
      pager.current?.scrollTo({ x: index * width, y: 0, animated });
      setPageIndex(index);
    },
    [width],
  );

  // Keep the current page in view when the width changes, for example on rotation.
  useEffect(() => {
    pager.current?.scrollTo({ x: pageIndex * width, y: 0, animated: false });
    // Only a new width moves the pager here; page changes scroll by themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [width]);

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener(HOME_PRESSED, () =>
      showPage(homeIndex),
    );
    return () => sub.remove();
  }, [showPage, homeIndex]);

  // On a site page, Back goes back in the page, then to Home. On Home, HomeScreen handles Back.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const page = SITE_PAGES[pageIndex];
      if (page === undefined) {
        return false;
      }
      if (!sitePages.current.get(page.id)?.goBack()) {
        showPage(homeIndex);
      }
      return true;
    });
    return () => sub.remove();
  }, [pageIndex, showPage, homeIndex]);

  const onSitePage = pageIndex < homeIndex;

  return (
    <>
      <StatusBar
        barStyle={onSitePage || dark ? 'light-content' : 'dark-content'}
      />
      <ScrollView
        ref={pager}
        horizontal
        pagingEnabled
        // On a site page the page gets every touch; it reports a swipe left itself (SitePageView).
        scrollEnabled={pageIndex === homeIndex}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentOffset={{ x: homeIndex * width, y: 0 }}
        onLayout={() => showPage(pageIndex, false)}
        onMomentumScrollEnd={event =>
          setPageIndex(Math.round(event.nativeEvent.contentOffset.x / width))
        }
      >
        {SITE_PAGES.map((page, index) => (
          <View key={page.id} style={{ width }}>
            <SitePageView
              page={page}
              onSwipeLeft={() => showPage(index + 1)}
              ref={handle => {
                if (handle) {
                  sitePages.current.set(page.id, handle);
                } else {
                  sitePages.current.delete(page.id);
                }
              }}
            />
          </View>
        ))}
        <View style={{ width }}>
          <HomeScreen />
        </View>
      </ScrollView>
    </>
  );
}

export default function App() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <Launcher />
    </SafeAreaProvider>
  );
}
