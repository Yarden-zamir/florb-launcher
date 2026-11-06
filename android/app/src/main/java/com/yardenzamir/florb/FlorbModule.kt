package com.yardenzamir.florb

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.yardenzamir.florb.specs.NativeFlorbSpec

/** JavaScript side: `specs/NativeFlorb.ts`. */
class FlorbModule(context: ReactApplicationContext) : NativeFlorbSpec(context) {

  override fun getName(): String = NAME

  private val launcher: MainActivity?
    get() = MainActivity.current

  override fun getConfig(): String = LauncherConfig.readJson(reactApplicationContext)

  override fun setConfig(json: String) {
    // Parse first, so a configuration that the pager cannot show never gets stored.
    val config = LauncherConfig.parse(json)
    LauncherConfig.writeJson(reactApplicationContext, json)
    UiThreadUtil.runOnUiThread { launcher?.applyConfig(config) }
  }

  override fun openSettings() {
    reactApplicationContext.startActivity(
      Intent(reactApplicationContext, SettingsActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    )
  }

  override fun setLauncherApps(json: String) {
    LauncherAppList.update(reactApplicationContext, json)
    UiThreadUtil.runOnUiThread { launcher?.appsChanged() }
  }

  override fun showPage(x: Double, y: Double) {
    UiThreadUtil.runOnUiThread { launcher?.showPage(x.toInt(), y.toInt()) }
  }

  override fun pickElements(paneId: String) {
    UiThreadUtil.runOnUiThread { launcher?.pickElements(paneId) }
  }

  override fun openSignIn(url: String) {
    reactApplicationContext.startActivity(
      Intent(reactApplicationContext, SignInActivity::class.java)
        .putExtra(SignInActivity.EXTRA_URL, url)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    )
  }

  // --- Icon packs (IconPacks.kt) ---------------------------------------------------------------------------------

  /** Runs icon work off the JavaScript thread. Rendering a pack for every app takes a moment on first use. */
  private fun iconWork(promise: Promise, work: () -> Any?) {
    iconExecutor.execute {
      try {
        promise.resolve(work())
      } catch (error: Exception) {
        promise.reject("icon_pack", error.message ?: error.toString(), error)
      }
    }
  }

  override fun listIconPacks(promise: Promise) = iconWork(promise) { IconPacks.list(reactApplicationContext).toString() }

  override fun saveIconPack(json: String, promise: Promise) = iconWork(promise) { IconPacks.save(reactApplicationContext, json); null }

  override fun removeIconPack(packId: String, promise: Promise) =
    iconWork(promise) { IconPacks.remove(reactApplicationContext, packId); null }

  override fun loadIconPack(packId: String, promise: Promise) =
    iconWork(promise) { IconPacks.load(reactApplicationContext, packId).toString() }

  override fun listPackIcons(packId: String, promise: Promise) =
    iconWork(promise) { IconPacks.names(reactApplicationContext, packId).toString() }

  override fun renderPackIcon(packId: String, name: String, promise: Promise) =
    iconWork(promise) { IconPacks.render(reactApplicationContext, packId, name) }

  companion object {
    const val NAME = "Florb"
    private val iconExecutor = java.util.concurrent.Executors.newFixedThreadPool(3)
  }
}

/** Opens the notification shade. The public API has no call for this; launchers use the status bar service. */
@SuppressLint("WrongConstant")
fun expandNotifications(context: Context) {
  try {
    val service = context.getSystemService("statusbar")
    service.javaClass.getMethod("expandNotificationsPanel").invoke(service)
  } catch (_: ReflectiveOperationException) {
    // Not available on this Android build: the swipe does nothing.
  }
}

class FlorbPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == FlorbModule.NAME) FlorbModule(reactContext) else null

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
    mapOf(
      FlorbModule.NAME to
        ReactModuleInfo(
          name = FlorbModule.NAME,
          className = FlorbModule.NAME,
          canOverrideExistingModule = false,
          needsEagerInit = false,
          isCxxModule = false,
          isTurboModule = true,
        )
    )
  }
}
