// 홈 화면에 설치한 앱이 예전 화면을 계속 보여 주지 않게 함
// version.json 의 ver 가 <html data-ver> 와 다르면 새 화면으로 다시 엶. 찍은 영상이나 쓰던 글이 있으면 기다림
(function () {
  const mine = document.documentElement.dataset.ver;
  const busy = () => !!document.querySelector('.mz') || !!(window.appBusy && window.appBusy()) || [...document.querySelectorAll('video')].some(v => v.srcObject)
    || [...document.querySelectorAll('textarea,input[type=text],input:not([type])')].some(e => e.offsetParent && e.value.trim() && e.value !== e.defaultValue);
  async function check() {
    try {
      const { ver } = await (await fetch('version.json?t=' + Date.now(), { cache: 'no-store' })).json(), u = new URL(location.href);
      if (!ver || String(ver) === mine || u.searchParams.get('v') === String(ver) || busy()) return; // 같은 버전으로 두 번 다시 열지 않음
      u.searchParams.set('v', ver); location.replace(u.href);
    } catch { /* 인터넷이 없으면 그대로 씀 */ }
  }
  check();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
})();
