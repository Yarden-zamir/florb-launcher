package com.yardenzamir.florb

import android.content.Intent
import android.net.Uri
import android.provider.Settings

/**
 * The intents of search rows (README R53, R54). Each one has a fixed scheme; the text that goes in is a contact's own
 * data or typed text that [SearchRules.valid] checked. Android opens each in the person's default app, and shows its
 * own chooser only when there is no default.
 */
object SearchIntents {
  const val WAZE_PACKAGE = "com.waze"
  const val WHATSAPP_PACKAGE = "com.whatsapp"
  const val MAPS_PACKAGE = "com.google.android.apps.maps"

  /** The dialer with the number; the person taps Call there. No CALL_PHONE permission. */
  fun dial(number: String) = Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null))

  fun message(number: String) = Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", number, null))

  fun email(address: String) = Intent(Intent.ACTION_SENDTO, Uri.fromParts("mailto", address, null))

  fun browse(address: String) = Intent(Intent.ACTION_VIEW, Uri.parse(address)).addCategory(Intent.CATEGORY_BROWSABLE)

  /** The default maps app, searching for [place]. */
  fun maps(place: String) = Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=${Uri.encode(place)}"))

  /** Directions in Google Maps when it is installed, else the default maps app ([maps]). */
  fun navigate(place: String, installed: Set<String>) =
    if (MAPS_PACKAGE in installed) Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=${Uri.encode(place)}")).setPackage(MAPS_PACKAGE) else maps(place)

  /** Directions in Waze; the Waze website when Waze is not installed. */
  fun waze(place: String, installed: Set<String>) =
    Intent(Intent.ACTION_VIEW, Uri.parse("https://waze.com/ul?q=${Uri.encode(place)}&navigate=yes")).also {
      if (WAZE_PACKAGE in installed) it.setPackage(WAZE_PACKAGE)
    }

  /** A chat in WhatsApp; the WhatsApp website when WhatsApp is not installed. The number needs its country code. */
  fun whatsapp(number: String, installed: Set<String>) =
    Intent(Intent.ACTION_VIEW, Uri.parse("https://wa.me/${number.filter { it in '0'..'9' }}")).also {
      if (WHATSAPP_PACKAGE in installed) it.setPackage(WHATSAPP_PACKAGE)
    }

  fun quick(action: SearchRules.QuickAction, value: String, installed: Set<String>): Intent {
    require(SearchRules.valid(action, value)) { "Unchecked quick action ${action.json}" }
    return when (action) {
      SearchRules.QuickAction.CALL -> dial(value)
      SearchRules.QuickAction.MESSAGE -> message(value)
      SearchRules.QuickAction.WHATSAPP -> whatsapp(value, installed)
      SearchRules.QuickAction.EMAIL -> email(value)
      SearchRules.QuickAction.BROWSE -> browse(value)
      SearchRules.QuickAction.MAPS -> maps(value)
      SearchRules.QuickAction.NAVIGATE -> navigate(value, installed)
      SearchRules.QuickAction.WAZE -> waze(value, installed)
    }
  }

  fun settings(page: SearchRules.SettingsPage): Intent =
    Intent(
      when (page) {
        SearchRules.SettingsPage.WIFI -> Settings.ACTION_WIFI_SETTINGS
        SearchRules.SettingsPage.BLUETOOTH -> Settings.ACTION_BLUETOOTH_SETTINGS
        SearchRules.SettingsPage.BATTERY -> Intent.ACTION_POWER_USAGE_SUMMARY
        SearchRules.SettingsPage.DISPLAY -> Settings.ACTION_DISPLAY_SETTINGS
        SearchRules.SettingsPage.SOUND -> Settings.ACTION_SOUND_SETTINGS
        SearchRules.SettingsPage.NOTIFICATIONS -> NOTIFICATION_SETTINGS
        SearchRules.SettingsPage.APPS -> Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS
        SearchRules.SettingsPage.DEFAULT_APPS -> Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS
        SearchRules.SettingsPage.LOCATION -> Settings.ACTION_LOCATION_SOURCE_SETTINGS
        SearchRules.SettingsPage.SECURITY -> Settings.ACTION_SECURITY_SETTINGS
        SearchRules.SettingsPage.PRIVACY -> Settings.ACTION_PRIVACY_SETTINGS
        SearchRules.SettingsPage.STORAGE -> Settings.ACTION_INTERNAL_STORAGE_SETTINGS
        SearchRules.SettingsPage.DATE -> Settings.ACTION_DATE_SETTINGS
        SearchRules.SettingsPage.LANGUAGE -> Settings.ACTION_LOCALE_SETTINGS
        SearchRules.SettingsPage.ACCESSIBILITY -> Settings.ACTION_ACCESSIBILITY_SETTINGS
        SearchRules.SettingsPage.NETWORK -> Settings.ACTION_WIRELESS_SETTINGS
        SearchRules.SettingsPage.AIRPLANE -> Settings.ACTION_AIRPLANE_MODE_SETTINGS
        SearchRules.SettingsPage.NFC -> Settings.ACTION_NFC_SETTINGS
        SearchRules.SettingsPage.VPN -> Settings.ACTION_VPN_SETTINGS
        SearchRules.SettingsPage.CAST -> Settings.ACTION_CAST_SETTINGS
        SearchRules.SettingsPage.NIGHT_LIGHT -> Settings.ACTION_NIGHT_DISPLAY_SETTINGS
        SearchRules.SettingsPage.DEVELOPER -> Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS
        SearchRules.SettingsPage.ABOUT -> Settings.ACTION_DEVICE_INFO_SETTINGS
        SearchRules.SettingsPage.ALL -> Settings.ACTION_SETTINGS
      }
    )

  /** `Settings.ACTION_ALL_APPS_NOTIFICATION_SETTINGS` needs Android 13; this action works from Android 8. */
  private const val NOTIFICATION_SETTINGS = "android.settings.NOTIFICATION_SETTINGS"
}
