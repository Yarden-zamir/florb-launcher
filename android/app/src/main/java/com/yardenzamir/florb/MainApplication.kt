package com.yardenzamir.florb

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.yardenzamir.florb.apps.AppPlatform

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          add(FlorbPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    Diagnostics.start(this)
    SafeMode.start(this)
    // The last app list for the first paint; it also starts the read of the new one.
    Guard.run("last app list") {
      LauncherAppList.restore(this)
      val apps = AppPlatform.get(this)
      val main = android.os.Handler(mainLooper)
      apps.listen { if (ProfileApps.update(this, apps.profiles, apps.apps.orEmpty()) { app -> apps.privateIcon(app.iconFile) != null }) main.post(Guard.runnable("profiles") { MainActivity.current?.profilesChanged() }) }
    }
    // Safe mode shows the APK's pages only (README R80).
    if (!SafeMode.active) LauncherBundles.load(this)
    // A start that runs this long without a crash is a good start: earlier crashes no longer count.
    android.os.Handler(mainLooper).postDelayed(Guard.runnable("good start") { SafeMode.startedWell(this) }, CrashLoop.WINDOW_MS)
    loadReactNative(this)
  }
}
