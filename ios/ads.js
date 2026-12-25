import mobileAds, { AdsConsent, AdEventType, InterstitialAd, RewardedAd, RewardedAdEventType } from 'react-native-google-mobile-ads';
import { requestTrackingPermissionsAsync } from 'expo-tracking-transparency';

// AdMob units of the Charge Ready iOS app.
const UNITS = { rewarded: 'ca-app-pub-4806456321928531/4826894496', interstitial: 'ca-app-pub-4806456321928531/6507321026' };

// Same interface as the Android AdBridge: the page reads readiness from window.__ads and asks through postMessage.
export const BRIDGE = `window.__ads={};window.ChargeReadyAds={ready:k=>!!__ads[k],privacyNeeded:()=>!!__ads.privacy,privacy:()=>ReactNativeWebView.postMessage('{"privacy":1}'),show:(id,kind)=>ReactNativeWebView.postMessage(JSON.stringify({id,kind}))};true;`;

// Asks for consent and tracking permission, then keeps one rewarded and one interstitial ad loaded for the page.
export function startAds(run) {
  const ready = {}, pending = {};
  let privacy = false;
  const push = () => run(`window.__ads=${JSON.stringify({ rewarded: !!ready.rewarded, interstitial: !!ready.interstitial, privacy })};true;`);
  const reply = (id, ok) => run(`window.__adDone(${JSON.stringify(id)},${ok});true;`);
  const finish = (kind, ok) => { reply(pending[kind], ok); pending[kind] = null; load(kind); };

  const load = (kind) => {
    const rewarded = kind === 'rewarded';
    const ad = rewarded ? RewardedAd.createForAdRequest(UNITS.rewarded) : InterstitialAd.createForAdRequest(UNITS.interstitial);
    let earned = !rewarded;
    ad.addAdEventListener(rewarded ? RewardedAdEventType.LOADED : AdEventType.LOADED, () => { ready[kind] = ad; push(); });
    if (rewarded) ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => { earned = true; });
    ad.addAdEventListener(AdEventType.CLOSED, () => finish(kind, earned));
    ad.addAdEventListener(AdEventType.ERROR, () => { if (!pending[kind]) setTimeout(() => load(kind), 30000); });
    ad.load();
  };

  const show = (id, kind) => {
    const ad = ready[kind];
    if (!ad) return reply(id, false);
    ready[kind] = null;
    pending[kind] = id;
    push();
    ad.show().catch(() => finish(kind, false));
  };

  // Like Android: ads start once consent is settled, or when the consent check itself fails.
  (async () => {
    const info = await AdsConsent.gatherConsent().catch(() => null);
    privacy = info?.privacyOptionsRequirementStatus === 'REQUIRED';
    await requestTrackingPermissionsAsync().catch(() => {});
    if (info && !info.canRequestAds) return push();
    await mobileAds().initialize();
    load('rewarded');
    load('interstitial');
    push();
  })();

  return {
    onLoad: push,
    onMessage: (e) => {
      const m = JSON.parse(e.nativeEvent.data);
      if (m.privacy) AdsConsent.showPrivacyOptionsForm().catch(() => {});
      else show(m.id, m.kind);
    },
  };
}
