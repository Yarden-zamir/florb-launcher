package com.yardenzamir.florb

import android.Manifest
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiInfo
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.util.Calendar

/**
 * The facts of the context rules on this phone (README R82), and the mode that they pick ([Focus.ruleMode]). It
 * listens only while a mode has a rule, and to Wi-Fi and Bluetooth only while a rule names them and Android allows
 * it. No polling: Android tells of each change, and a timer runs only to the next edge of a time window. Use it on the
 * UI thread. The names that it reads never leave the phone.
 */
object FocusContext {
  private val main by lazy { Handler(Looper.getMainLooper()) }
  private val tick = Runnable { evaluate() }
  private var app: Context? = null
  private var modes: List<FocusModes.Mode> = emptyList()
  private var automations: List<Automations.Automation> = emptyList()
  private val gate = Automations.Gate()
  /** An action that waits until the launcher shows ([runPending]), and since when. */
  private var pending: Pair<FlorbAction, Long>? = null

  /** The rules of the modes and of the automations. */
  private val rules: List<FocusRules.Rule>
    get() = modes.mapNotNull { it.rule } + automations.map { it.rule }

  private var charging = false
  private var headphones = false
  private var wifi: String? = null
  /** Connected Bluetooth devices: name by address. */
  private val bluetooth = mutableMapOf<String, String>()

  private var batteryReceiver: BroadcastReceiver? = null
  private var audioCallback: AudioDeviceCallback? = null
  private var wifiCallback: ConnectivityManager.NetworkCallback? = null
  private var bluetoothReceiver: BroadcastReceiver? = null

  /** The modes or the automations of the layout changed. */
  fun setRules(context: Context, nextModes: List<FocusModes.Mode>, nextAutomations: List<Automations.Automation>) {
    app = context.applicationContext
    if (nextModes == modes && nextAutomations == automations) return
    modes = nextModes
    automations = nextAutomations
    gate.keep(nextAutomations.map { it.id }.toSet())
    listen()
    evaluate()
  }

  /** The launcher shows: an action that waits runs now, unless it waited longer than [Automations.WAIT_MS]. */
  fun runPending() {
    val context = app ?: return
    val (action, since) = pending ?: return
    pending = null
    if (System.currentTimeMillis() - since < Automations.WAIT_MS) main.post(Guard.runnable("automation") { FlorbActionActivity.run(context, action) })
  }

  private fun runAutomation(context: Context, automation: Automations.Automation, decision: Automations.Decision) {
    val kind = automation.action::class.simpleName
    when (decision) {
      Automations.Decision.NOTHING -> return
      Automations.Decision.TOO_SOON -> Diagnostics.record(Diagnostics.Tag.FOCUS, "Automation ${automation.id} did not run $kind: it ran less than 10 minutes ago")
      Automations.Decision.HOUR_FULL -> Diagnostics.record(Diagnostics.Tag.FOCUS, "Automation ${automation.id} did not run $kind: ${Automations.PER_HOUR} automations ran in the last hour")
      Automations.Decision.RUN -> {
        val now = MainActivity.current?.isStartedNow() == true || Automations.runsAtOnce(automation.action)
        Diagnostics.record(Diagnostics.Tag.FOCUS, "Automation ${automation.id} ${if (now) "ran" else "waits for the launcher to run"} $kind")
        if (now) FlorbActionActivity.run(context, automation.action) else pending = automation.action to System.currentTimeMillis()
      }
    }
  }

  /** An Android access changed, or the launcher comes to the front: listen again and test the rules now. */
  fun refresh() {
    listen()
    evaluate()
  }

  /** `wifi` and `bluetooth` when a rule needs them and Android does not allow them (`FocusState.missing`). */
  fun missing(context: Context): List<String> =
    listOfNotNull(
      "wifi".takeIf { rules.any { it.needsLocation } && !locationAllowed(context) },
      "bluetooth".takeIf { rules.any { it.needsBluetooth } && !bluetoothAllowed(context) },
    )

  fun locationAllowed(context: Context) = context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

  fun bluetoothAllowed(context: Context) =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.S || context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

  // A broken event of Android costs that event, never the Home process (README R79).
  private fun evaluate() = Guard.run("focus rules") { test() }

  private fun test() {
    val context = app ?: return
    main.removeCallbacks(tick)
    val now = Calendar.getInstance()
    val minute = now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE)
    val facts = FocusRules.Facts(minute, now.get(Calendar.DAY_OF_WEEK) - 1, wifi, bluetooth.values.toSet(), charging, headphones)
    val picked = FocusRules.pick(modes, facts)
    if (picked != Focus.state(context).rule) Diagnostics.record(Diagnostics.Tag.FOCUS, "The rules picked ${picked ?: "no mode"}")
    Focus.ruleMode(context, picked)
    val time = System.currentTimeMillis()
    for (automation in automations) runAutomation(context, automation, gate.step(automation.id, FocusRules.matches(automation.rule, facts), time))
    FocusRules.minutesToNextEdge(rules, minute)?.let { minutes ->
      val seconds = now.get(Calendar.SECOND)
      main.postDelayed(tick, minutes * 60_000L - seconds * 1000L + 500)
    }
  }

  private fun changed() = main.post { evaluate() }

  private fun listen() {
    val context = app ?: return
    val rules = rules
    val any = rules.isNotEmpty()
    val conditions = rules.flatMap { it.conditions }
    listenBattery(context, any && conditions.any { it is FocusRules.Condition.Charging })
    listenAudio(context, any && conditions.any { it is FocusRules.Condition.Headphones })
    listenWifi(context, rules.any { it.needsLocation } && locationAllowed(context))
    listenBluetooth(context, rules.any { it.needsBluetooth } && bluetoothAllowed(context))
  }

  private fun register(context: Context, receiver: BroadcastReceiver, filter: IntentFilter): Intent? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
    else context.registerReceiver(receiver, filter)

  private fun listenBattery(context: Context, on: Boolean) {
    if (on == (batteryReceiver != null)) return
    if (!on) {
      batteryReceiver?.let(context::unregisterReceiver)
      batteryReceiver = null
      return
    }
    val receiver =
      object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = Guard.run("focus battery") {
          val next = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
          if (next != charging) {
            charging = next
            evaluate()
          }
        }
      }
    batteryReceiver = receiver
    // The battery broadcast is sticky: the first answer is the state now.
    register(context, receiver, IntentFilter(Intent.ACTION_BATTERY_CHANGED))?.let { charging = it.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0 }
  }

  private val HEADPHONES =
    setOf(AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_USB_HEADSET) +
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setOf(AudioDeviceInfo.TYPE_BLE_HEADSET) else emptySet()

  private fun listenAudio(context: Context, on: Boolean) {
    val audio = context.getSystemService(AudioManager::class.java) ?: return
    if (on == (audioCallback != null)) return
    if (!on) {
      audioCallback?.let(audio::unregisterAudioDeviceCallback)
      audioCallback = null
      return
    }
    val read = {
      val next = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type in HEADPHONES }
      if (next != headphones) {
        headphones = next
        evaluate()
      }
    }
    val callback =
      object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) = read()

        override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) = read()
      }
    audioCallback = callback
    // The callback answers once at once with the devices that are there.
    audio.registerAudioDeviceCallback(callback, main)
  }

  /** The Wi-Fi name without quotes; null for none or for Android's "<unknown ssid>" (no Location access). */
  private fun ssid(info: WifiInfo?): String? = info?.ssid?.removeSurrounding("\"")?.takeIf { it.isNotEmpty() && it != WifiManager.UNKNOWN_SSID }

  private fun listenWifi(context: Context, on: Boolean) {
    val connectivity = context.getSystemService(ConnectivityManager::class.java) ?: return
    if (on == (wifiCallback != null)) return
    if (!on) {
      wifiCallback?.let(connectivity::unregisterNetworkCallback)
      wifiCallback = null
      if (wifi != null) {
        wifi = null
        changed()
      }
      return
    }
    // Android calls these on its own thread.
    fun update(next: String?) {
      main.post {
        if (next != wifi) {
          wifi = next
          evaluate()
        }
      }
    }
    val callback =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        // Android 12 and later give the name only to a callback that asks for location data.
        object : ConnectivityManager.NetworkCallback(FLAG_INCLUDE_LOCATION_INFO) {
          override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            update(ssid(capabilities.transportInfo as? WifiInfo))
          }

          override fun onLost(network: Network) = update(null)
        }
      } else {
        object : ConnectivityManager.NetworkCallback() {
          override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            @Suppress("DEPRECATION") update(ssid(context.getSystemService(WifiManager::class.java)?.connectionInfo))
          }

          override fun onLost(network: Network) = update(null)
        }
      }
    wifiCallback = callback
    connectivity.registerNetworkCallback(NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(), callback)
  }

  @Suppress("MissingPermission") // listenBluetooth runs only with bluetoothAllowed.
  private fun nameOf(device: BluetoothDevice): String? = device.name

  @Suppress("MissingPermission")
  private fun listenBluetooth(context: Context, on: Boolean) {
    if (on == (bluetoothReceiver != null)) return
    if (!on) {
      bluetoothReceiver?.let(context::unregisterReceiver)
      bluetoothReceiver = null
      if (bluetooth.isNotEmpty()) {
        bluetooth.clear()
        changed()
      }
      return
    }
    val receiver =
      object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = Guard.run("focus bluetooth") {
          val device =
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
            else @Suppress("DEPRECATION") intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)) ?: return@run
          if (intent.action == BluetoothDevice.ACTION_ACL_CONNECTED) bluetooth[device.address] = nameOf(device) ?: return@run else bluetooth.remove(device.address)
          evaluate()
        }
      }
    bluetoothReceiver = receiver
    register(context, receiver, IntentFilter().apply {
      addAction(BluetoothDevice.ACTION_ACL_CONNECTED)
      addAction(BluetoothDevice.ACTION_ACL_DISCONNECTED)
    })
    // The devices that are connected now: audio devices, which a car or headphones are. Android answers later.
    val adapter = context.getSystemService(BluetoothManager::class.java)?.adapter ?: return
    for (profile in listOf(BluetoothProfile.A2DP, BluetoothProfile.HEADSET)) {
      adapter.getProfileProxy(
        context,
        object : BluetoothProfile.ServiceListener {
          override fun onServiceConnected(kind: Int, proxy: BluetoothProfile) {
            val found = proxy.connectedDevices.mapNotNull { device -> nameOf(device)?.let { device.address to it } }
            adapter.closeProfileProxy(kind, proxy)
            main.post {
              if (bluetoothReceiver != null && found.any { (address, _) -> address !in bluetooth }) {
                bluetooth.putAll(found)
                evaluate()
              }
            }
          }

          override fun onServiceDisconnected(kind: Int) = Unit
        },
        profile,
      )
    }
  }
}
