package com.yardenzamir.florb.apps

import com.yardenzamir.florb.BridgeMessages
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AppKeyTest {
  private val screen = AppKey.screenOf("com.app.Second")

  @Test
  fun `the main app of Florb's own profile keeps its package name`() {
    for (name in listOf("com.whatsapp", "il.co.Bit", "com.a1.b2", "android", "com.x_1.y")) {
      assertEquals(AppKey(name), AppKey.parse(name))
      assertEquals(name, AppKey(name).toString())
    }
  }

  @Test
  fun `another profile and another screen go into the key and come back`() {
    for (key in listOf(AppKey("com.app", 10), AppKey("com.app", 999), AppKey("com.app", 0, screen), AppKey("com.app", 10, screen))) {
      assertEquals(key, AppKey.parse(key.toString()))
      assertTrue(BridgeMessages.isPackageName(key.toString()))
    }
    assertEquals("com.app.10", AppKey("com.app", 10).toString())
    assertEquals(AppKey("com.app", 10), AppKey("com.app", 10, screen).app)
  }

  @Test
  fun `a screen is no segment of a package name for any class`() {
    for (index in 0 until 500) assertTrue(AppKey.screenOf("com.app.Main$index").matches(Regex("[0-9][0-9a-f]{7}")))
  }

  @Test
  fun `text that is no key stays a package name`() {
    for (text in listOf("", "10", "com.app.10.1a.x", "com.app.1x", "com.app.99999999999999999999")) assertEquals(AppKey(text), AppKey.parse(text))
  }
}
