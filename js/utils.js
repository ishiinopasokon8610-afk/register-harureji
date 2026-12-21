// XSS対策：商品名・会員名など、ユーザーが入力した文字列をHTMLに挿入する前に無害化する
function escapeHtml(str) {
    if (str === undefined || str === null) return '';
    return String(str).replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
}

function checkPointExpiry(cust) {
    if (!cust || !cust.points || cust.points <= 0) return { expired: false, expiringSoon: false, daysLeft: 365 };
    const updatedAt = cust.pointsUpdatedAt ? new Date(cust.pointsUpdatedAt).getTime() : Date.now();
    const expiryDate = updatedAt + (365 * 24 * 60 * 60 * 1000);
    const now = Date.now();
    const daysLeft = Math.ceil((expiryDate - now) / (1000 * 60 * 60 * 24));

    if (daysLeft <= 0) {
        return { expired: true, expiringSoon: false, daysLeft: 0 };
    } else if (daysLeft <= 30) {
        return { expired: false, expiringSoon: true, daysLeft: daysLeft };
    }
    return { expired: false, expiringSoon: false, daysLeft: daysLeft };
}

function calculateAge(cust) {
    if (cust && cust.birthday) {
        const birthDate = new Date(cust.birthday);
        if (!isNaN(birthDate.getTime())) {
            const today = new Date();
            let age = today.getFullYear() - birthDate.getFullYear();
            const m = today.getMonth() - birthDate.getMonth();
            if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
                age--;
            }
            return age;
        }
    }
    return (cust && cust.age !== undefined) ? cust.age : 0;
}

// ==========================================
// 人間らしい音声選択・抑揚まわり
// ------------------------------------------
// ブラウザ既定のまま SpeechSynthesisUtterance を使うと、
//   ・機械的でロボットっぽい既定音声が選ばれがち
//   ・毎回まったく同じ速度・高さで喋るため単調に聞こえる
// という問題があるため、
//   ① 端末内に入っている自然な日本語音声をなるべく優先して選ぶ
//   ② 呼び出しごとに速度・ピッチをわずかにゆらす（人間の声の揺らぎに近づける）
// の2点を追加している。
// ==========================================
let cachedJapaneseVoice = null;

// 自然に聞こえやすい音声を優先順位付きで探す
// （端末・ブラウザによって搭載音声が異なるため、複数候補を用意しフォールバックする）
function pickNaturalJapaneseVoice() {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return null;

    const jaVoices = voices.filter(v => v.lang && v.lang.toLowerCase().startsWith('ja'));
    if (jaVoices.length === 0) return null;

    const preferredNames = ['Google 日本語', 'Kyoko', 'O-Ren', 'Microsoft Nanami', 'Microsoft Keita', 'Microsoft Ayumi'];
    for (const name of preferredNames) {
        const found = jaVoices.find(v => v.name.includes(name));
        if (found) return found;
    }
    // 端末内蔵（ローカル）の音声は、ネットワーク経由の合成音より自然に聞こえることが多いため次点で優先
    const localVoice = jaVoices.find(v => v.localService);
    if (localVoice) return localVoice;

    return jaVoices[0];
}

// 音声一覧は非同期に読み込まれる（'voiceschanged'）ため、読み込み完了時に候補をキャッシュしておく
(function initJapaneseVoiceCache() {
    if (!('speechSynthesis' in window)) return;
    const tryPick = () => {
        const v = pickNaturalJapaneseVoice();
        if (v) cachedJapaneseVoice = v;
    };
    tryPick();
    window.speechSynthesis.onvoiceschanged = tryPick;
})();

function speak(text) {
    const currentClerk = clerks.find(c => c.name === activeClerkName);
    if (currentClerk && currentClerk.voiceEnabled === false) {
        return;
    }

    if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const uttr = new SpeechSynthesisUtterance(text);
        uttr.lang = 'ja-JP';
        uttr.volume = 1.0;

        // 毎回まったく同じ速度・高さだと機械的に聞こえるため、人間の声の揺らぎに近づけて
        // わずかにランダムなゆらぎを持たせる（速度: 0.95〜1.05倍、ピッチ: 0.95〜1.10倍）
        uttr.rate = 0.95 + Math.random() * 0.1;
        uttr.pitch = 0.95 + Math.random() * 0.15;

        if (!cachedJapaneseVoice) cachedJapaneseVoice = pickNaturalJapaneseVoice();
        if (cachedJapaneseVoice) uttr.voice = cachedJapaneseVoice;

        window.speechSynthesis.speak(uttr);
    }
}

function speakVoice(text) {
    playSound('click');
    speak(text);
    if (document.getElementById('register-screen').classList.contains('active')) {
        const input = getJanInput();
        if (input) input.focus();
    }
}

function playSound(type) {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (type === 'beep') {
        osc.type = 'sine'; osc.frequency.setValueAtTime(1000, audioCtx.currentTime);
        gain.gain.setValueAtTime(0.6, audioCtx.currentTime);
        osc.start(); osc.stop(audioCtx.currentTime + 0.1);
    } else if (type === 'click') {
        osc.type = 'square'; osc.frequency.setValueAtTime(400, audioCtx.currentTime);
        gain.gain.setValueAtTime(0.4, audioCtx.currentTime);
        osc.start(); osc.stop(audioCtx.currentTime + 0.05);
    } else if (type === 'success') {
        osc.type = 'sine'; osc.frequency.setValueAtTime(800, audioCtx.currentTime); osc.frequency.setValueAtTime(1200, audioCtx.currentTime + 0.1);
        gain.gain.setValueAtTime(0.6, audioCtx.currentTime);
        osc.start(); osc.stop(audioCtx.currentTime + 0.3);
    } else if (type === 'error') {
        osc.type = 'sawtooth'; osc.frequency.setValueAtTime(200, audioCtx.currentTime);
        gain.gain.setValueAtTime(0.6, audioCtx.currentTime);
        osc.start(); osc.stop(audioCtx.currentTime + 0.3);
    }
}

// 時計の常時更新
setInterval(() => {
    const now = new Date();
    const timeStr = now.toTimeString().split(' ')[0];
    const clockEl = document.getElementById('global-clock');
    if (clockEl) clockEl.innerText = timeStr;
}, 1000);

let isComposing = false;
function autoHalfWidth(e) {
    if (isComposing) return;
    const el = e.target;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const converted = el.value.replace(/[Ａ-Ｚａ-ｚ０-９！-～]/g, function(s) {
        return String.fromCharCode(s.charCodeAt(0) - 0xFEE0);
    }).replace(/ /g, ' ');
    if (el.value !== converted) {
        el.value = converted;
        el.setSelectionRange(start, end);
    }
}

function applyAutoHalfWidth(elementId) {
    const el = document.getElementById(elementId);
    if (el) {
        el.addEventListener('compositionstart', () => { isComposing = true; });
        el.addEventListener('compositionend', (e) => {
            isComposing = false;
            autoHalfWidth(e);
        });
        el.addEventListener('input', autoHalfWidth);
    }
}

// 画面スリープ防止 (Wake Lock)
let wakeLock = null;
async function requestWakeLock() {
    if ('wakeLock' in navigator) {
        try {
            wakeLock = await navigator.wakeLock.request('screen');
            wakeLock.addEventListener('release', () => { wakeLock = null; });
        } catch (err) { console.error(err); }
    }
}
requestWakeLock();
document.addEventListener('visibilitychange', async () => {
    if (wakeLock !== null && document.visibilityState === 'visible') { await requestWakeLock(); }
});

// Undo / Redo ショートカット
document.addEventListener('keydown', function(e) {
    if (e.ctrlKey && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        if (cartHistory.length > 0) {
            redoStack.push(JSON.parse(JSON.stringify(cart)));
            cart = cartHistory.pop();
            updateReceipt();
            playSound('click');
            speak("まえ に もどし まし た");
        } else {
            playSound('error');
            speak("これ以上戻せません");
        }
    } else if (e.ctrlKey && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        if (redoStack.length > 0) {
            cartHistory.push(JSON.parse(JSON.stringify(cart)));
            cart = redoStack.pop();
            updateReceipt();
            playSound('click');
            speak("つぎ に すすみ まし た");
        } else {
            playSound('error');
            speak("これ以上進めません");
        }
    }
});

function initAbly() {
    const apiKey = document.getElementById('api-key-input').value.trim();
    if (!apiKey) return;
    try {
        if (typeof Ably !== 'undefined' && !ably) {
            ably = new Ably.Realtime({ key: apiKey });
            channel = ably.channels.get('hightech-pos-channel');
            channel.subscribe('update-cart', (message) => {
                cart = message.data.cart;
                currentTotal = message.data.total;
                billingAmount = message.data.billing || currentTotal;
                currentDeposit = message.data.deposit || 0;
                currentChange = message.data.change || 0;
                usedPoints = message.data.pointsUsed || 0;
                isRegisterPaused = !!message.data.isPaused;
                lastScannedBarcode = message.data.lastBarcode || "";
                selectedPayment = message.data.payment || selectedPayment;
                customerDisplayMemberInfo = message.data.member || null;
                updatePauseUI();
                updateCustomerDisplay();
            });

            channel.subscribe('age-check-event', (message) => {
                const data = message.data || {};
                // 「自分自身が発生させたイベント」は必ず反応する（自分の会計フローを完了させるため）。
                const isOwnDevice = data.senderId && typeof POS_DEVICE_ID !== 'undefined' && data.senderId === POS_DEVICE_ID;
                const isCustDisplay = typeof isCustomerDisplayDevice === 'function' && isCustomerDisplayDevice();

                if (data.action === 'start') {
                    // 'start' は、発生元の端末自身か、「客用ディスプレイ」に設定されている端末だけが反応する
                    // （そうしないと、店舗内の他のレジ端末にまで年齢確認画面が出てしまうため）。
                    if (!isOwnDevice && !isCustDisplay) return;
                    pendingAgeCheckItem = data.item;
                    showAgeCheckModals();
                } else if (data.action === 'cancel' || data.action === 'success') {
                    // 'success' / 'cancel' は客用端末（客が同意ボタンを押した端末）が発行するイベントのため、
                    // 発行元は「start」を出した端末（主にレジ本体＝店員側）とは別の端末になる。
                    // この結果を待っているのは「startを受け取って年齢確認待ち中
                    // （pendingAgeCheckItemがセット済み）」の端末なので、そちらにも必ず届ける必要がある。
                    // （客用ディスプレイ自身は自分の送信イベントとしてisOwnDeviceで既に反応する）
                    if (!isOwnDevice && !pendingAgeCheckItem) return;
                    if (data.action === 'cancel') {
                        onAgeCheckCancel();
                    } else {
                        onAgeCheckSuccess();
                    }
                }
            });

            // 詐欺注意モーダル関連（年齢確認と同じ仕組みだが、客用画面にのみ表示する）
            channel.subscribe('fraud-warning-event', (message) => {
                const data = message.data || {};
                const isOwnDevice = data.senderId && typeof POS_DEVICE_ID !== 'undefined' && data.senderId === POS_DEVICE_ID;
                const isCustDisplay = typeof isCustomerDisplayDevice === 'function' && isCustomerDisplayDevice();

                if (data.action === 'start') {
                    // 発生元の端末自身か、「客用ディスプレイ」に設定されている端末だけが反応する
                    if (!isOwnDevice && !isCustDisplay) return;
                    pendingFraudCheckItem = data.item;
                    showFraudWarningModal();
                } else if (data.action === 'success') {
                    if (!isOwnDevice && !pendingFraudCheckItem) return;
                    onFraudWarningAgreed();
                }
            });
        }
    } catch (e) { console.error(e); }
}

function broadcastState() {
    if (channel) {
        channel.publish('update-cart', { 
            cart: cart, 
            total: currentTotal, 
            billing: billingAmount,
            deposit: currentDeposit, 
            change: currentChange,
            pointsUsed: usedPoints,
            isPaused: isRegisterPaused,
            lastBarcode: lastScannedBarcode,
            payment: (typeof selectedPayment !== 'undefined') ? selectedPayment : '現金',
            member: (typeof customerDisplayMemberInfo !== 'undefined') ? customerDisplayMemberInfo : null
        });
    }
}

// ネットワーク切断・復帰の自動検知
window.addEventListener('offline', () => {
    playSound('error');
    if (typeof showCustomConfirm === 'function') {
        showCustomConfirm("インターネットに接続していません", "いんたーねっと に せつぞく し て い ませ ん", () => {}, false);
    }
});

window.addEventListener('online', () => {
    playSound('success');
    if (typeof showCustomConfirm === 'function') {
        showCustomConfirm("オンラインに復旧しました！", "おんらいん に ふっきゅう し まし た！", () => {}, false);
    }
});

// 縦画面・横画面の判定
// ------------------------------------------
// 以前は「スマホサイズで縦画面」の場合に強制的に回転を促すオーバーレイを
// 表示していたが、スマホでも快適に使えるようレイアウトを対応させたため、
// 極端に幅が狭い端末（スマホより小さいごく一部の機器）以外では
// 縦画面のままでも操作できるようにした。
function checkOrientation() {
    const overlay = document.getElementById('orientation-overlay');
    if (!overlay) return;
    const isPortrait = window.innerHeight > window.innerWidth;
    const isTooNarrow = window.innerWidth < 340; // スマホ対応の下限を下回る場合のみ案内
    if (isPortrait && isTooNarrow) {
        overlay.style.display = 'flex';
    } else {
        overlay.style.display = 'none';
    }
}
window.addEventListener('resize', checkOrientation);
window.addEventListener('orientationchange', checkOrientation);
(function(){
'use strict';
function $(id){return document.getElementById(id);}
function sound(n){if(typeof playSound==='function')playSound(n);}
function msg(t){if(typeof showCustomConfirm==='function')showCustomConfirm(t,t,function(){},true);else alert(t);}

/* 右下の時計 → 大きく表示（見た目はここで指定。どの画面サイズでもはみ出さない） */
var timer=null,ID='hf-bigclock';
function draw(){
  var box=$(ID);if(!box)return;
  var d=new Date(),z=function(n){return ('0'+n).slice(-2);};
  box.children[0].textContent=(d.getMonth()+1)+'月'+d.getDate()+'日（'+'日月火水木金土'.charAt(d.getDay())+'）';
  box.children[1].textContent=d.getHours()+':'+z(d.getMinutes())+':'+z(d.getSeconds());
}
document.addEventListener('click',function(e){
  var open=$(ID);
  if(open&&open.contains(e.target)){e.stopPropagation();clearInterval(timer);open.remove();return;}
  if(e.target&&e.target.id==='global-clock'){
    e.stopPropagation();var b=document.createElement('div');b.id=ID;
    b.style.cssText='position:fixed;inset:0;z-index:2147482500;background:#000;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:sans-serif;font-variant-numeric:tabular-nums;line-height:1.2;white-space:nowrap;cursor:pointer';
    b.innerHTML='<div style="font-size:min(6vw,8vh)"></div><div style="font-size:min(18vw,40vh)"></div>';
    (document.fullscreenElement&&document.fullscreenElement!==document.documentElement?document.fullscreenElement:document.body).appendChild(b);
    draw();timer=setInterval(draw,500);
  }
},true);

})();

/* 「店長にする」ボタン：ここで直接受け取る */
(function(){
'use strict';
function sound(n){if(typeof playSound==='function')playSound(n);}
function msg(t){if(typeof showCustomConfirm==='function')showCustomConfirm(t,t,function(){},true);else alert(t);}
function makeManager(index){
    var c=clerks[index],code=String((c&&c.barcode)||'').trim();
    if(!navigator.onLine){sound('error');msg('オフラインでは店長を変更できません。');return;}
    if(!/^[0-9]{4,}$/.test(code)){sound('error');msg('店長にするには、数字4桁以上のバーコードを登録してください。');return;}
    var w=document.createElement('div');
    w.style.cssText='position:fixed;inset:0;z-index:2147482600;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center';
    w.innerHTML='<div style="background:#fff;color:#000;padding:16px;border:1px solid #888;width:min(90vw,360px);box-sizing:border-box;text-align:left"><p id="hf-q" style="margin:0 0 12px;font-weight:bold"></p><label for="hf-old">今の店長のバーコードを読み取ってください</label><input id="hf-old" type="password" inputmode="numeric" autocomplete="off" style="width:100%;box-sizing:border-box;font-size:20px;padding:6px;margin-top:4px"><p id="hf-err" style="color:#c00;font-size:13px;min-height:1.4em;margin:6px 0"></p><div style="text-align:right"><button id="hf-ng" style="padding:8px 16px;margin-right:8px">キャンセル</button><button id="hf-ok" style="padding:8px 16px">店長にする</button></div></div>';
    document.body.appendChild(w);
    w.querySelector('#hf-q').textContent=c.name+' さんを店長にします（今の店長は解除されます）';
    var input=w.querySelector('#hf-old'),ok=w.querySelector('#hf-ok');input.focus();
    w.querySelector('#hf-ng').onclick=function(){w.remove();};
    async function run(){
      var old=input.value.replace(/[０-９]/g,function(ch){return String.fromCharCode(ch.charCodeAt(0)-0xFEE0);}).trim();if(!old||ok.disabled)return;ok.disabled=true;
      try{
        await firebase.auth().setPersistence(firebase.auth.Auth.Persistence.SESSION);
        var res=await firebase.auth().signInWithEmailAndPassword(MANAGER_AUTH_EMAIL,MANAGER_AUTH_PREFIX+old);
        await res.user.updatePassword(MANAGER_AUTH_PREFIX+code);
      }catch(e){
       if(!(typeof isLocalManagerBarcode==='function'&&isLocalManagerBarcode(old))){
        ok.disabled=false;input.value='';sound('error');
        var c2=(e&&e.code)||'';
        w.querySelector('#hf-err').textContent=(c2==='auth/invalid-credential'||c2==='auth/wrong-password')?'今の店長のバーコードが違います。':'変更できませんでした（'+(c2||(e&&e.message)||e)+'）';
        input.focus();return;
       }
      }
      clerks.forEach(function(x){if(x.name==='店長')x.name='店員';x.isManager=false;delete x.manager;delete x.role;});
      clerks[index].name='店長';clerks[index].isManager=true;
      localStorage.setItem('pos_clerks',JSON.stringify(clerks));
      activeClerkName='店長';localStorage.setItem('pos_active_clerk','店長');
      renderClerks();w.remove();sound('success');msg('店長を変更しました。このバーコードが店長認証になります。');
    }
    ok.onclick=run;input.onkeydown=function(e){if(e.key==='Enter'){e.preventDefault();e.stopPropagation();run();}};
  }
document.addEventListener('click',function(e){
  var b=e.target&&e.target.closest&&e.target.closest('[onclick^="changeToManager("]');
  if(!b)return;
  e.preventDefault();e.stopImmediatePropagation();
  try{makeManager(parseInt(b.getAttribute('onclick').replace(/\D/g,''),10));}
  catch(err){alert('店長の変更でエラー: '+err.message);}
},true);
})();
