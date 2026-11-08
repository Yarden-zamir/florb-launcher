package com.yardenzamir.florb

import com.yardenzamir.florb.LauncherBundles.Bundle
import com.yardenzamir.florb.LauncherBundles.Refused
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The fixtures come from bin/bundle-lib.mjs with a throwaway key (bundle-key.txt, scripts/make-bundle-fixtures.mjs), so
 * both sides read one format.
 */
class LauncherBundlesTest {
  private fun resource(name: String) = requireNotNull(javaClass.classLoader?.getResource(name)).readText()
  private val key = requireNotNull(LauncherBundles.hex(resource("bundle-key.txt").trim()))

  @Test
  fun `a bundle with the right signature passes, with its files`() {
    val bundle = Bundle.check(resource("bundle-ok.json"), key, 0)
    assertEquals("test-1", bundle.version)
    assertEquals(13, bundle.appVersionCode)
    assertEquals(5, bundle.sequence)
    assertEquals("<!doctype html><p>grid ✓</p>", bundle.files["grid.html"])
    assertEquals(setOf("grid.html", "drawer.html", "search.html", "sheet.html", "canvas.html", "assets/app.js"), bundle.files.keys)
  }

  @Test
  fun `another key, a changed payload or the old minAppVersionCode field is refused with the reason`() {
    val text = resource("bundle-ok.json")
    val refusal = { block: () -> Unit -> assertThrows(Refused::class.java) { block() }.message ?: "" }
    assertTrue(refusal { Bundle.check(text, requireNotNull(LauncherBundles.hex(LauncherBundles.PUBLIC_KEY)), 0) }.contains("signature"))
    assertTrue(refusal { Bundle.check(text.replace("drawer</p>", "drawer!</p>"), key, 0) }.contains("signature"))
    assertTrue(refusal { Bundle.check(resource("bundle-min-app.json"), key, 0) }.contains("appVersionCode is not a whole number"))
    assertTrue(refusal { Bundle.check("{}", key, 0) }.contains("not a Florb bundle"))
    assertTrue(refusal { Bundle.check("not json", key, 0) }.contains("not valid"))
  }

  /** docs/bundles.md RB9: a bundle for another version code passes the check, but serves only that exact version code. */
  @Test
  fun `a bundle serves only the app version code that it was built for`() {
    val other = Bundle.check(resource("bundle-other-app.json"), key, 0)
    assertEquals(999, other.appVersionCode)
    assertTrue(LauncherBundles.isForThisApp(BuildConfig.VERSION_CODE))
    assertFalse(LauncherBundles.isForThisApp(BuildConfig.VERSION_CODE - 1))
    assertFalse(LauncherBundles.isForThisApp(BuildConfig.VERSION_CODE + 1))
  }

  /** docs/bundles.md RB8: the bundle-ok.json fixture has sequence 5. */
  @Test
  fun `a lower sequence than the phone took is refused, the same one passes`() {
    val text = resource("bundle-ok.json")
    assertEquals(5, Bundle.check(text, key, 5).sequence)
    assertEquals(5, Bundle.check(text, key, 4).sequence)
    val older = assertThrows(Refused::class.java) { Bundle.check(text, key, 6) }.message ?: ""
    assertTrue(older, older.contains("sequence 5") && older.contains("took sequence 6"))
    val missing = assertThrows(Refused::class.java) { Bundle.check(resource("bundle-no-sequence.json"), key, 0) }.message ?: ""
    assertTrue(missing, missing.contains("sequence is not a whole number"))
  }

  @Test
  fun `paths stay inside the bundle folder`() {
    for (good in listOf("grid.html", "assets/grid-AzO_1.js")) assertTrue(good, LauncherBundles.isPath(good))
    for (bad in listOf("", "../x", "a/../b", "/abs", "a//b", "a/./b", "a\\b", "é.js", "a b")) assertFalse(bad, LauncherBundles.isPath(bad))
  }

  @Test
  fun `hex reads only hex`() {
    assertEquals(listOf<Byte>(0x0f, -1), LauncherBundles.hex("0fFF")?.toList())
    assertEquals(null, LauncherBundles.hex("0g"))
    assertEquals(null, LauncherBundles.hex("abc"))
  }
}
