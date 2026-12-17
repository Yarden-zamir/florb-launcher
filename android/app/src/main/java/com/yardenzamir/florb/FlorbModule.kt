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
import org.json.JSONArray
import org.json.JSONObject

/** JavaScript side: `specs/NativeFlorb.ts`. */
class FlorbModule(context: ReactApplicationContext) : NativeFlorbSpec(context) {

  override fun getName(): String = NAME

  private val launcher: MainActivity?
    get() = MainActivity.current

  override fun getConfig(): String = LauncherConfig.readJson(reactApplicationContext)

  override fun getFocus(): String = Focus.state(reactApplicationContext).pageJson(System.currentTimeMillis()).toString()

  // The void methods run on React Native's module thread and answer nothing: a throw there ends the Home process, so
  // each one is guarded (README R79). JavaScript checks its values first (src/store.ts), so a failure is a Florb bug.

  override fun setConfig(json: String) =
    Guard.run("setConfig") {
      // Parse first, so a configuration that the pager cannot show never gets stored.
      val config = LauncherConfig.parse(json)
      LauncherConfig.writeJson(reactApplicationContext, json)
      onUiThread("applyConfig") { launcher?.applyConfig(config) }
    }

  override fun openSettings() =
    Guard.run("openSettings") {
      reactApplicationContext.startActivity(Intent(reactApplicationContext, SettingsActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

  override fun openSearchSettings() =
    Guard.run("openSearchSettings") {
      reactApplicationContext.startActivity(
        Intent(reactApplicationContext, MainActivity::class.java).putExtra(MainActivity.EXTRA_SEARCH_SETTINGS, true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }

  override fun setLauncherApps(json: String) =
    Guard.run("setLauncherApps") {
      LauncherAppList.update(reactApplicationContext, json)
      onUiThread("appsChanged") { launcher?.appsChanged() }
    }

  override fun missingPackages(names: String, promise: Promise) =
    offThread(promise) {
      val list = JSONArray(names)
      JSONArray(GoneApps.missing(reactApplicationContext.packageManager, (0 until list.length()).map { list.getString(it) })).toString()
    }

  override fun changeLauncherData(json: String, promise: Promise) {
    // The UI thread: the pages write their keys there, so no page write comes between the check and the write.
    UiThreadUtil.runOnUiThread {
      try {
        promise.resolve(LayoutStore.changeLauncherData(reactApplicationContext, JSONObject(json)))
      } catch (error: Exception) {
        promise.reject("florb", error.message ?: error.toString(), error)
      }
    }
  }

  override fun showPage(x: Double, y: Double) = onUiThread("showPage") { launcher?.showPage(x.toInt(), y.toInt()) }

  override fun pickElements(paneId: String) = onUiThread("pickElements") { launcher?.pickElements(paneId) }

  override fun openAddSite(url: String) =
    Guard.run("openAddSite") {
      val address = url.takeIf { it.isNotEmpty() }
      require(address == null || BridgeMessages.isHttpsAddress(address)) { "The address is not an https address" }
      reactApplicationContext.startActivity(SheetActivity.intent(reactApplicationContext, SheetActivity.Mode.ADD_SITE, address).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

  override fun openFlorbActions() =
    Guard.run("openFlorbActions") {
      reactApplicationContext.startActivity(SheetActivity.intent(reactApplicationContext, SheetActivity.Mode.ACTIONS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

  override fun openSignIn(url: String) =
    Guard.run("openSignIn") {
      reactApplicationContext.startActivity(
        Intent(reactApplicationContext, SignInActivity::class.java)
          .putExtra(SignInActivity.EXTRA_URL, url)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      )
    }

  private fun onUiThread(label: String, block: () -> Unit) {
    UiThreadUtil.runOnUiThread(Guard.runnable(label, block))
  }

  /** Runs work off the JavaScript thread: rendering a pack for every app, or checking a bundle, takes a moment. */
  private fun offThread(promise: Promise, work: () -> Any?) {
    executor.execute {
      try {
        promise.resolve(work())
      } catch (error: Exception) {
        promise.reject("florb", error.message ?: error.toString(), error)
      }
    }
  }

  // --- Icon packs (IconPacks.kt) ---------------------------------------------------------------------------------

  override fun listIconPacks(promise: Promise) = offThread(promise) { IconPacks.list(reactApplicationContext).toString() }

  override fun saveIconPack(json: String, promise: Promise) = offThread(promise) { IconPacks.save(reactApplicationContext, json); null }

  override fun removeIconPack(packId: String, promise: Promise) =
    offThread(promise) { IconPacks.remove(reactApplicationContext, packId); null }

  override fun widgetReport(promise: Promise) {
    // The widget host belongs to the UI thread; the report itself reads Android's lists off it.
    UiThreadUtil.runOnUiThread {
      val widgets = launcher?.widgetReporter()
      offThread(promise) { widgets?.report()?.toString() ?: "" }
    }
  }

  override fun readDiagnostics(afterSeq: Double, promise: Promise) =
    offThread(promise) { Diagnostics.after(afterSeq.toLong()).toString() }

  override fun loadIconPack(packId: String, promise: Promise) =
    offThread(promise) { IconPacks.load(reactApplicationContext, packId).toString() }

  override fun listPackIcons(packId: String, promise: Promise) =
    offThread(promise) { IconPacks.names(reactApplicationContext, packId).toString() }

  override fun renderPackIcon(packId: String, name: String, promise: Promise) =
    offThread(promise) { IconPacks.render(reactApplicationContext, packId, name) }

  // --- Signed bundles of the launcher pages (LauncherBundles.kt, README R39) ---------------------------------------

  override fun installLauncherBundle(address: String, text: String, promise: Promise) =
    offThread(promise) {
      LauncherBundles.install(reactApplicationContext, address, text).toString().also { swapWhenHidden() }
    }

  override fun clearLauncherBundle(promise: Promise) =
    offThread(promise) { LauncherBundles.clear(reactApplicationContext).toString().also { swapWhenHidden() } }

  override fun launcherBundleStatus(promise: Promise) = offThread(promise) { LauncherBundles.status(reactApplicationContext).toString() }

  private fun swapWhenHidden() = onUiThread("swapBundleIfHidden") { MainActivity.current?.swapBundleIfHidden() }

  companion object {
    const val NAME = "Florb"
    private val executor = java.util.concurrent.Executors.newFixedThreadPool(3)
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
