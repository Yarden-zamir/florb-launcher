package com.yardenzamir.florb.apps

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AppCatalogTest {
  private val own = Profile(0, Profile.Kind.OWN, quiet = false, unlocked = true)
  private val work = Profile(10, Profile.Kind.WORK, quiet = false, unlocked = true)
  private val private = Profile(12, Profile.Kind.PRIVATE, quiet = false, unlocked = true)

  private fun screen(name: String, profile: Long = 0, className: String = "$name.Main", stamp: String = "v1", suspended: Boolean = false) =
    Screen(profile, name, className, "Label of $name", stamp, suspended)

  private fun build(profiles: List<Profile>, vararg screens: Screen, previous: List<App> = emptyList(), style: String = "s") =
    AppCatalog.build("com.florb", profiles, screens.toList(), previous, style)

  private fun keys(apps: List<App>) = apps.map { it.key.toString() }

  @Test
  fun `the same app of another profile is another entry, and Florb is none`() {
    val apps = build(listOf(own, work), screen("com.florb"), screen("com.chat"), screen("com.chat", profile = 10), screen("com.florb", profile = 10))
    assertEquals(listOf("com.chat", "com.chat.10"), keys(apps))
  }

  @Test
  fun `the first screen of an app has the plain key, the others their own, and each screen shows once`() {
    val second = screen("com.app", className = "com.app.Second")
    val apps = build(listOf(own), screen("com.app"), second, second, screen("com.none", className = AppCatalog.NO_SCREEN))
    assertEquals(listOf("com.app", "com.app.0.${AppKey.screenOf("com.app.Second")}"), keys(apps))
  }

  @Test
  fun `a locked private space shows nothing, also not its last apps`() {
    val open = build(listOf(own, private), screen("com.a"), screen("com.bank", profile = 12))
    assertEquals(listOf(false, true), open.map { it.private })
    for (locked in listOf(private.copy(quiet = true), private.copy(unlocked = false))) {
      assertEquals(listOf("com.a"), keys(build(listOf(own, locked), screen("com.a"), screen("com.bank", profile = 12), previous = open)))
    }
  }

  @Test
  fun `a paused work profile keeps its apps, and they are paused`() {
    val running = build(listOf(own, work), screen("com.a"), screen("com.mail", profile = 10))
    val paused = work.copy(quiet = true)
    assertEquals(listOf("com.a", "com.mail.10"), keys(build(listOf(own, paused), screen("com.a"), previous = running)))
    val listed = build(listOf(own, paused), screen("com.a"), screen("com.mail", profile = 10), previous = running)
    assertEquals(listOf(false, true), listed.map { it.paused })
    // The profile runs and has no apps any more: they are gone.
    assertEquals(listOf("com.a"), keys(build(listOf(own, work), screen("com.a"), previous = running)))
  }

  @Test
  fun `an icon file has a new name exactly when the icon can change`() {
    fun file(screen: Screen, style: String = "s") = build(listOf(own), screen, style = style).single().iconFile
    val before = file(screen("com.a"))
    assertEquals(before, file(screen("com.a").copy(label = "Another name", updated = 9)))
    for (after in listOf(file(screen("com.a", stamp = "v2")), file(screen("com.a", className = "com.a.Christmas")), file(screen("com.a", suspended = true)), file(screen("com.a"), "round"))) {
      assertNotEquals(before, after)
    }
  }

  @Test
  fun `an app shows its earlier icon until the new one is there, and never the icon of another app or profile`() {
    val app = build(listOf(own), screen("com.a", stamp = "v2")).single()
    val old = build(listOf(own), screen("com.a")).single().iconFile
    val others = setOf("com.a.10-1a2b.png", "com.a.0.1a2b3c4d-1a2b.png", "com.ab-1a2b.png", "$old.tmp")
    assertEquals(null, AppCatalog.iconFor(app, others))
    assertEquals(old, AppCatalog.iconFor(app, others + old))
    assertEquals(app.iconFile, AppCatalog.iconFor(app, others + old + app.iconFile))
  }

  @Test
  fun `a private icon that is drawn after the lock does not come in`() {
    val icons = PrivateIcons()
    icons.keep(setOf("a", "b"))
    assertTrue(icons.put("a", ByteArray(1)))
    icons.keep(emptySet())
    assertEquals(null, icons.get("a"))
    assertFalse(icons.put("b", ByteArray(1)))
    assertEquals(null, icons.get("b"))
  }

  @Test
  fun `an unused icon file goes after the grace time, and one that is used again stays`() {
    val files = StaleFiles(graceMs = 100)
    assertEquals(emptySet<String>(), files.sweep(setOf("a", "b"), setOf("a"), now = 0))
    assertEquals(emptySet<String>(), files.sweep(setOf("a", "b"), setOf("a"), now = 99))
    assertEquals(emptySet<String>(), files.sweep(setOf("a", "b"), setOf("a", "b"), now = 150))
    assertEquals(emptySet<String>(), files.sweep(setOf("a", "b"), setOf("a"), now = 200))
    assertEquals(setOf("b"), files.sweep(setOf("a", "b"), setOf("a"), now = 300))
  }

  @Test
  fun `the app platform does not import React Native`() {
    val sources = File("src/main/java/com/yardenzamir/florb/apps").listFiles().orEmpty()
    assertTrue(sources.isNotEmpty())
    for (source in sources) assertFalse(source.name, source.readText().contains("com.facebook"))
  }
}
