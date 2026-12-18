import { noteProviderLinkOrigin } from "@/utils/providerLinks/linkRoute";
import { redirectSystemPath } from "./nativeIntent";

// The music notification on Android opens the app with this link
// (react-native-track-player's MusicService), and Expo Router used to send it
// to the library route with "notification.click" as the library id: Sentry
// REACT-NATIVE-EM and EN. How the app's own routes take it is pinned in
// utils/appLinking.test.ts.
const MUSIC_NOTIFICATION_LINK = "trackplayer://notification.click";

describe("redirectSystemPath", () => {
  test("goes nowhere when the music notification is tapped", () => {
    expect(
      redirectSystemPath({ path: MUSIC_NOTIFICATION_LINK, initial: false }),
    ).toBeNull();
  });

  test("starts the app as the launcher does when the notification launched it", () => {
    expect(
      redirectSystemPath({ path: MUSIC_NOTIFICATION_LINK, initial: true }),
    ).toBeNull();
  });

  test("goes nowhere for any other link of the music player", () => {
    expect(
      redirectSystemPath({
        path: "TrackPlayer://notification.click",
        initial: false,
      }),
    ).toBeNull();
    expect(
      redirectSystemPath({ path: "trackplayer://", initial: true }),
    ).toBeNull();
  });

  test("passes the app's own links through untouched", () => {
    for (const path of [
      "streamyfin:///",
      "streamyfin://",
      "streamyfin://topshelf/item?id=f137a2dd21bbc1b99aa5c0f6bf02a805",
      "streamyfin://topshelf/play?id=f137a2dd21bbc1b99aa5c0f6bf02a805",
      "/(auth)/(tabs)/(home)",
    ]) {
      expect(redirectSystemPath({ path, initial: true })).toBe(path);
      expect(redirectSystemPath({ path, initial: false })).toBe(path);
    }
  });

  // The scheme alone decides: a link of the app that happens to mention the
  // music player is still the app's.
  test("keeps an app link whose path mentions the music player", () => {
    const path = "streamyfin://search?q=trackplayer://notification.click";
    expect(redirectSystemPath({ path, initial: false })).toBe(path);
  });

  // Expo Router would read the lone word as a library id and open the
  // library route with "open" as its id.
  test("gives a bare provider link a segment the resolver reports invalid", () => {
    for (const initial of [true, false]) {
      expect(redirectSystemPath({ path: "streamyfin://open", initial })).toBe(
        "/open/invalid",
      );
      expect(redirectSystemPath({ path: "streamyfin://open/", initial })).toBe(
        "/open/invalid",
      );
      expect(redirectSystemPath({ path: "STREAMYFIN://Open", initial })).toBe(
        "/open/invalid",
      );
    }
  });

  test("passes a provider link with a provider through untouched", () => {
    for (const path of [
      "streamyfin://open/imdb/tt0133093",
      "streamyfin://open/tvdb/121361",
      "streamyfin://open/imdb",
      "streamyfin://opener",
    ]) {
      expect(redirectSystemPath({ path, initial: true })).toBe(path);
      expect(redirectSystemPath({ path, initial: false })).toBe(path);
    }
  });

  describe("a provider link in the running app", () => {
    afterEach(() => noteProviderLinkOrigin([]));

    // Expo Router would switch to Home's tab, or pop the full-screen route
    // away, and Back would not find the screen the link interrupted.
    test.each([
      [["(auth)", "(tabs)", "(tv-settings)"]],
      [["(auth)", "now-playing"]],
      [["(auth)", "player", "direct-player"]],
      [["(auth)", "linked", "(home)", "items", "page"]],
    ])("opens over the whole app from %j", (segments) => {
      noteProviderLinkOrigin(segments);

      expect(
        redirectSystemPath({
          path: "streamyfin://open/imdb/tt0133093",
          initial: false,
        }),
      ).toBe("/linked/open/imdb/tt0133093");
      expect(
        redirectSystemPath({ path: "streamyfin://open", initial: false }),
      ).toBe("/linked/open/invalid");
      expect(
        redirectSystemPath({ path: "/open/tvdb/121361", initial: false }),
      ).toBe("/linked/open/tvdb/121361");
    });

    test.each([
      [["(auth)", "(tabs)", "(search)", "persons", "[personId]"]],
      [["(auth)", "(tabs)", "(home)"]],
      [["login"]],
      [[]],
    ])("stays in the tab's stack from %j", (segments) => {
      noteProviderLinkOrigin(segments);
      const path = "streamyfin://open/imdb/tt0133093";

      expect(redirectSystemPath({ path, initial: false })).toBe(path);
    });

    test("leaves a launch link and the app's other links alone", () => {
      noteProviderLinkOrigin(["(auth)", "(tabs)", "(tv-settings)"]);

      expect(
        redirectSystemPath({
          path: "streamyfin://open/imdb/tt0133093",
          initial: true,
        }),
      ).toBe("streamyfin://open/imdb/tt0133093");
      for (const path of [
        "streamyfin://topshelf/item?id=1",
        "streamyfin://opener",
      ]) {
        expect(redirectSystemPath({ path, initial: false })).toBe(path);
      }
    });
  });
});
