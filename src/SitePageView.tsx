import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from 'react';
import { Keyboard, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import WebView, { type WebViewNavigation } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { destination, outsideLink, type SitePage } from './sitePages';

export type SitePageHandle = {
  /** Goes back in the page history. Returns false when the page is at its start. */
  goBack(): boolean;
};

type Props = {
  page: SitePage;
  /** The person swiped left on the page, outside content that scrolls sideways: show the page to the right. */
  onSwipeLeft(): void;
  ref?: Ref<SitePageHandle>;
};

// The typings of react-native-webview 14 default the props generic to `undefined`, which makes every prop `never`.
const SiteWebView = WebView<object>;

const SWIPE_LEFT = 'quiet-launcher:swipe-left';

/**
 * On a site page the launcher pager takes no touches: a native pager grabs a sideways drag before the page can say
 * that the drag belongs to a carousel. So the page itself reports a clear swipe to the left that does not start on
 * content that scrolls sideways or handles its own drags (`touch-action: none`), and the launcher then turns the page.
 * Known limit: the page turns after the finger lifts, not under the finger.
 */
const SWIPE_DETECTOR = `(function () {
  if (window.__quietLauncherSwipe) return;
  window.__quietLauncherSwipe = true;
  var start = null;
  function handlesSideways(el) {
    for (; el && el.nodeType === 1 && el !== document.documentElement; el = el.parentElement) {
      var style = getComputedStyle(el);
      if (style.touchAction === 'none') return true;
      if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) return true;
    }
    return false;
  }
  document.addEventListener('touchstart', function (e) {
    var touch = e.touches[0];
    start = e.touches.length === 1 && !handlesSideways(e.target)
      ? { x: touch.clientX, y: touch.clientY, time: Date.now() }
      : null;
  }, { passive: true, capture: true });
  document.addEventListener('touchend', function (e) {
    if (!start) return;
    var touch = e.changedTouches[0];
    var dx = touch.clientX - start.x;
    var dy = touch.clientY - start.y;
    var quick = Date.now() - start.time < 1200;
    start = null;
    if (quick && dx < -Math.max(60, innerWidth * 0.2) && Math.abs(dy) < Math.abs(dx) * 0.5) {
      window.ReactNativeWebView.postMessage('${SWIPE_LEFT}');
    }
  }, { passive: true, capture: true });
  document.addEventListener('touchcancel', function () { start = null; }, { passive: true, capture: true });
})();
true;`;

async function openOutside(url: string): Promise<void> {
  const link = outsideLink(url);
  if (link === null) {
    return;
  }
  try {
    await Linking.openURL(link.url);
  } catch (error) {
    if (link.fallback === null) {
      throw error;
    }
    await Linking.openURL(link.fallback);
  }
}

/** One website as a launcher page. Cookies and site storage stay on the phone, so a sign-in survives restarts. */
export function SitePageView({ page, onSwipeLeft, ref }: Props) {
  const insets = useSafeAreaInsets();
  const webView = useRef<WebView<object>>(null);
  const [url, setUrl] = useState(page.url);
  const [canGoBack, setCanGoBack] = useState(false);
  const [keyboard, setKeyboard] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  /** True after a sign-in page. The next app page clears history, so Back does not return to the sign-in form. */
  const signingIn = useRef(false);

  useImperativeHandle(
    ref,
    () => ({
      goBack() {
        if (!canGoBack) {
          return false;
        }
        webView.current?.goBack();
        return true;
      },
    }),
    [canGoBack],
  );

  // Android draws the launcher edge to edge, so the page makes room for the keyboard itself.
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', event =>
      setKeyboard(event.endCoordinates.height),
    );
    const hidden = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  const leave = useCallback(
    (target: string) => {
      openOutside(target).catch(() =>
        setNotice(`No app on this phone opens ${target}`),
      );
    },
    [],
  );

  const onShouldStart = useCallback(
    (request: ShouldStartLoadRequest) => {
      if (destination(page, request.url) !== 'outside') {
        return true;
      }
      leave(request.url);
      return false;
    },
    [page, leave],
  );

  const onNavigation = useCallback(
    (state: WebViewNavigation) => {
      setUrl(state.url);
      setCanGoBack(state.canGoBack);
      const where = destination(page, state.url);
      if (where === 'sign-in') {
        signingIn.current = true;
      } else if (where === 'page' && signingIn.current && !state.loading) {
        signingIn.current = false;
        webView.current?.clearHistory?.();
        setCanGoBack(false);
      }
    },
    [page],
  );

  const onSignInPage = destination(page, url) === 'sign-in';

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: page.themeColor,
          paddingTop: insets.top,
          paddingBottom: Math.max(insets.bottom, keyboard),
        },
      ]}
    >
      {onSignInPage && (
        <Pressable
          accessibilityRole="button"
          accessibilityHint={`Cancels the sign-in and goes back to ${page.label}`}
          style={styles.signInBar}
          onPress={() => {
            signingIn.current = false;
            webView.current?.injectJavaScript(
              `window.location.assign(${JSON.stringify(page.url)}); true;`,
            );
          }}
        >
          <Text style={styles.signInText} numberOfLines={2}>
            🔒 {hostOf(url)} · sign-in for {page.label}. Tap to cancel.
          </Text>
        </Pressable>
      )}
      {notice !== null && (
        <Pressable style={styles.signInBar} onPress={() => setNotice(null)}>
          <Text style={styles.signInText}>{notice} (tap to dismiss)</Text>
        </Pressable>
      )}
      <SiteWebView
        ref={webView}
        source={{ uri: page.url }}
        style={styles.web}
        // Every address goes through onShouldStartLoadWithRequest; an origin list would open links by itself.
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={onShouldStart}
        onNavigationStateChange={onNavigation}
        // `target="_blank"` links and window.open (Groceries' pay button) open outside.
        setSupportMultipleWindows
        javaScriptCanOpenWindowsAutomatically
        onOpenWindow={event => leave(event.nativeEvent.targetUrl)}
        injectedJavaScript={SWIPE_DETECTOR}
        onMessage={event => {
          if (
            event.nativeEvent.data === SWIPE_LEFT &&
            destination(page, event.nativeEvent.url) !== 'outside'
          ) {
            onSwipeLeft();
          }
        }}
        domStorageEnabled
        thirdPartyCookiesEnabled={false}
        allowFileAccess={false}
        allowsBackForwardNavigationGestures={false}
        setBuiltInZoomControls={false}
        overScrollMode="never"
        startInLoadingState
        renderError={(_domain, _code, description) => (
          <Pressable
            style={styles.error}
            onPress={() => webView.current?.reload()}
          >
            <Text style={styles.errorText}>
              Could not open {page.label}: {description}
              {'\n\n'}Tap to try again.
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

function hostOf(url: string): string {
  const afterScheme = url.split('://')[1] ?? url;
  return afterScheme.split('/')[0];
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  web: { flex: 1 },
  signInBar: {
    backgroundColor: '#1f1e1c',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  signInText: { color: '#ffffff', fontSize: 14 },
  error: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  errorText: { color: '#1f1e1c', fontSize: 16, textAlign: 'center' },
});
