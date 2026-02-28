const http = require("http");
const fs = require("fs");
const crypto = require("crypto");

const PORT = parseInt(process.env.PORT) || 3000;

console.log("Starting server on port " + PORT);

const db = { users: {}, requests: [], tokens: {} };
const DF = "/tmp/snake_db.json";

function sDB() {
  try {
    fs.writeFileSync(DF, JSON.stringify(db));
  } catch (e) {
    console.log("DB save error", e.message);
  }
}

function lDB() {
  try {
    if (fs.existsSync(DF)) {
      Object.assign(db, JSON.parse(fs.readFileSync(DF, "utf8")));
      console.log("DB loaded, users: " + Object.keys(db.users).length);
    }
  } catch (e) {
    console.log("DB load error", e.message);
  }
}

lDB();
setInterval(sDB, 30000);

function gId() {
  let i;
  do {
    i = String(Math.floor(100000 + Math.random() * 900000));
  } while (db.users[i]);
  return i;
}

function gTk() {
  return crypto.randomBytes(32).toString("hex");
}

function gU(t) {
  const u = db.tokens[t];
  if (u && db.users[u]) return { id: u, ...db.users[u] };
  return null;
}

const sse = {};

function sSSE(u, d) {
  if (sse[u]) {
    const m = "data: " + JSON.stringify(d) + "\n\n";
    sse[u] = sse[u].filter(function (r) {
      try {
        r.write(m);
        return true;
      } catch (e) {
        return false;
      }
    });
  }
}

function hAPI(req, res, path, body) {
  res.setHeader("Content-Type", "application/json");

  if (path === "/api/register" && req.method === "POST") {
    var t2 = body.token;
    var name = body.name;
    if (t2) {
      var u2 = gU(t2);
      if (u2) {
        if (name && name.trim())
          db.users[u2.id].name = name.trim().substring(0, 15);
        sDB();
        res.end(
          JSON.stringify({
            ok: 1,
            userId: u2.id,
            token: t2,
            user: db.users[u2.id],
          })
        );
        return;
      }
    }
    var uid = gId();
    var tok = gTk();
    db.users[uid] = {
      name: name && name.trim() ? name.trim().substring(0, 15) : "User",
      bestScore: 0,
      coins: 0,
      totalApples: 0,
      friends: [],
      token: tok,
    };
    db.tokens[tok] = uid;
    sDB();
    res.end(
      JSON.stringify({ ok: 1, userId: uid, token: tok, user: db.users[uid] })
    );
    return;
  }

  var at = body.token || "";
  var cu = gU(at);
  if (!cu) {
    res.statusCode = 401;
    res.end(JSON.stringify({ ok: 0, error: "Auth" }));
    return;
  }

  if (path === "/api/update") {
    var u = db.users[cu.id];
    if (body.name !== undefined)
      u.name = String(body.name).trim().substring(0, 15);
    if (body.bestScore !== undefined)
      u.bestScore = Math.max(u.bestScore, Number(body.bestScore) || 0);
    if (body.coins !== undefined) u.coins = Number(body.coins) || 0;
    if (body.totalApples !== undefined)
      u.totalApples = Number(body.totalApples) || 0;
    sDB();
    res.end(JSON.stringify({ ok: 1, user: u }));
    return;
  }

  if (path === "/api/friend/find") {
    var tgt = db.users[body.targetId];
    if (!tgt) {
      res.end(JSON.stringify({ ok: 0, error: "Not found" }));
      return;
    }
    res.end(
      JSON.stringify({
        ok: 1,
        user: {
          id: body.targetId,
          name: tgt.name,
          bestScore: tgt.bestScore,
        },
      })
    );
    return;
  }

  if (path === "/api/friend/request") {
    var targetId = body.targetId;
    if (targetId === cu.id) {
      res.end(JSON.stringify({ ok: 0, error: "Self" }));
      return;
    }
    if (!db.users[targetId]) {
      res.end(JSON.stringify({ ok: 0, error: "Not found" }));
      return;
    }
    if (
      db.users[cu.id].friends &&
      db.users[cu.id].friends.includes(targetId)
    ) {
      res.end(JSON.stringify({ ok: 0, error: "Already friends" }));
      return;
    }
    var ex = db.requests.find(function (r) {
      return (
        ((r.from === cu.id && r.to === targetId) ||
          (r.from === targetId && r.to === cu.id)) &&
        r.status === "pending"
      );
    });
    if (ex) {
      res.end(JSON.stringify({ ok: 0, error: "Request exists" }));
      return;
    }
    var rid =
      "r_" +
      Date.now() +
      "_" +
      Math.random().toString(36).substr(2, 6);
    db.requests.push({
      id: rid,
      from: cu.id,
      to: targetId,
      status: "pending",
      time: Date.now(),
    });
    sDB();
    sSSE(targetId, {
      type: "friend_request",
      from: cu.id,
      fromName: db.users[cu.id].name,
    });
    res.end(JSON.stringify({ ok: 1 }));
    return;
  }

  if (path === "/api/friend/accept") {
    var r2 = db.requests.find(function (x) {
      return (
        x.id === body.requestId &&
        x.to === cu.id &&
        x.status === "pending"
      );
    });
    if (!r2) {
      res.end(JSON.stringify({ ok: 0, error: "Not found" }));
      return;
    }
    r2.status = "accepted";
    if (!db.users[cu.id].friends) db.users[cu.id].friends = [];
    if (!db.users[r2.from].friends) db.users[r2.from].friends = [];
    if (!db.users[cu.id].friends.includes(r2.from))
      db.users[cu.id].friends.push(r2.from);
    if (!db.users[r2.from].friends.includes(cu.id))
      db.users[r2.from].friends.push(cu.id);
    sDB();
    sSSE(r2.from, {
      type: "friend_accepted",
      by: cu.id,
      byName: db.users[cu.id].name,
    });
    res.end(JSON.stringify({ ok: 1 }));
    return;
  }

  if (path === "/api/friend/reject") {
    db.requests = db.requests.filter(function (x) {
      return !(x.id === body.requestId && x.to === cu.id);
    });
    sDB();
    res.end(JSON.stringify({ ok: 1 }));
    return;
  }

  if (path === "/api/friend/cancel") {
    db.requests = db.requests.filter(function (x) {
      return !(x.id === body.requestId && x.from === cu.id);
    });
    sDB();
    res.end(JSON.stringify({ ok: 1 }));
    return;
  }

  if (path === "/api/friend/remove") {
    var u3 = db.users[cu.id];
    u3.friends = (u3.friends || []).filter(function (f) {
      return f !== body.friendId;
    });
    if (db.users[body.friendId]) {
      db.users[body.friendId].friends = (
        db.users[body.friendId].friends || []
      ).filter(function (f) {
        return f !== cu.id;
      });
    }
    sDB();
    sSSE(body.friendId, { type: "friend_removed", by: cu.id });
    res.end(JSON.stringify({ ok: 1 }));
    return;
  }

  if (path === "/api/friend/list") {
    var u4 = db.users[cu.id];
    var fr = (u4.friends || [])
      .map(function (fid) {
        var f = db.users[fid];
        return f
          ? { id: fid, name: f.name, bestScore: f.bestScore }
          : null;
      })
      .filter(Boolean);
    res.end(JSON.stringify({ ok: 1, friends: fr }));
    return;
  }

  if (path === "/api/friend/requests") {
    var inc = db.requests
      .filter(function (r) {
        return r.to === cu.id && r.status === "pending";
      })
      .map(function (r) {
        return {
          id: r.id,
          from: r.from,
          to: r.to,
          status: r.status,
          fromName: db.users[r.from] ? db.users[r.from].name : "?",
        };
      });
    var out = db.requests
      .filter(function (r) {
        return r.from === cu.id && r.status === "pending";
      })
      .map(function (r) {
        return {
          id: r.id,
          from: r.from,
          to: r.to,
          status: r.status,
          toName: db.users[r.to] ? db.users[r.to].name : "?",
        };
      });
    res.end(JSON.stringify({ ok: 1, incoming: inc, outgoing: out }));
    return;
  }

  if (path === "/api/admin") {
    if (body.password !== "br123") {
      res.end(JSON.stringify({ ok: 0, error: "Wrong password" }));
      return;
    }
    var u5 = db.users[cu.id];
    if (body.action === "addApples")
      u5.totalApples += Number(body.amount) || 0;
    if (body.action === "addCoins") u5.coins += Number(body.amount) || 0;
    sDB();
    res.end(JSON.stringify({ ok: 1, user: u5 }));
    return;
  }

  res.statusCode = 404;
  res.end(JSON.stringify({ ok: 0 }));
}

var HTML = [];
HTML.push('<!DOCTYPE html>');
HTML.push('<html lang="ru"><head>');
HTML.push('<meta charset="UTF-8">');
HTML.push('<meta name="viewport" content="width=device-width,initial-scale=1.0,user-scalable=no">');
HTML.push('<title>Snake Game</title>');
HTML.push('<style>');
HTML.push('*{margin:0;padding:0;box-sizing:border-box;-webkit-user-select:none;user-select:none}');
HTML.push('body{background:linear-gradient(135deg,#0f0c29,#302b63,#24243e);color:#fff;font-family:Segoe UI,Tahoma,sans-serif;min-height:100vh;overflow-x:hidden;touch-action:manipulation}');
HTML.push('.c{max-width:500px;margin:0 auto;padding:10px}');
HTML.push('.hd{display:flex;justify-content:space-between;align-items:center;padding:10px 15px;background:rgba(255,255,255,.1);border-radius:15px;margin-bottom:10px;flex-wrap:wrap;gap:5px}');
HTML.push('.hi{font-size:13px;display:flex;align-items:center;gap:4px}.hi span{font-weight:700;color:#ffd700}');
HTML.push('canvas{display:block;margin:0 auto;border-radius:15px;border:3px solid rgba(255,255,255,.2);background:#1a1a2e;touch-action:none}');
HTML.push('.b{padding:12px 24px;border:none;border-radius:12px;font-size:16px;font-weight:700;cursor:pointer;color:#fff;display:inline-flex;align-items:center;gap:6px;width:100%;justify-content:center}');
HTML.push('.b:active{transform:scale(.97)}');
HTML.push('.bp{background:linear-gradient(135deg,#00b09b,#96c93d);font-size:20px;padding:16px;margin:10px 0}');
HTML.push('.bs{background:linear-gradient(135deg,#667eea,#764ba2);flex:1;width:auto}');
HTML.push('.bi{background:linear-gradient(135deg,#f093fb,#f5576c);flex:1;width:auto}');
HTML.push('.bpr{background:linear-gradient(135deg,#4facfe,#00f2fe);flex:1;width:auto}');
HTML.push('.bf{background:linear-gradient(135deg,#f7971e,#ffd200);flex:1;width:auto;color:#333}');
HTML.push('.bad{background:linear-gradient(135deg,#333,#555);font-size:10px;padding:6px 10px;width:auto}');
HTML.push('.br{display:flex;gap:6px;margin:8px 0}');
HTML.push('.go{display:none;text-align:center;padding:30px 20px;background:rgba(255,255,255,.05);border-radius:20px;margin:10px 0}');
HTML.push('.go h2{font-size:28px;margin-bottom:10px;color:#ff6b6b}.go .gs{font-size:18px;margin:15px 0;line-height:2}');
HTML.push('.mo{display:none;position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,.7);z-index:100;justify-content:center;align-items:center;padding:20px}');
HTML.push('.mo.v{display:flex}');
HTML.push('.md{background:linear-gradient(135deg,#1a1a2e,#16213e);border-radius:20px;padding:25px;max-width:450px;width:100%;max-height:85vh;overflow-y:auto;border:2px solid rgba(255,255,255,.1)}');
HTML.push('.md h2{text-align:center;margin-bottom:20px;font-size:22px}');
HTML.push('.mc{background:#ff4757;border:none;color:#fff;padding:10px 20px;border-radius:10px;cursor:pointer;width:100%;font-size:16px;margin-top:15px;font-weight:700}');
HTML.push('.si{background:rgba(255,255,255,.08);border-radius:12px;padding:15px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px}');
HTML.push('.sn{flex:1;min-width:150px}.sn h3{font-size:16px;margin-bottom:4px}.sn p{font-size:12px;color:#aaa}');
HTML.push('.bb{background:linear-gradient(135deg,#f093fb,#f5576c);border:none;color:#fff;padding:8px 16px;border-radius:8px;cursor:pointer;font-size:13px;font-weight:700}');
HTML.push('.bb:disabled{background:#555;cursor:not-allowed}.bb.ow{background:#2ed573}');
HTML.push('.lb{background:rgba(255,255,255,.05);border-radius:20px;padding:20px;margin:15px 0}.lb h2{text-align:center;margin-bottom:15px;font-size:22px}');
HTML.push('.le{display:flex;justify-content:space-between;align-items:center;padding:10px 15px;background:rgba(255,255,255,.05);border-radius:10px;margin-bottom:6px;font-size:15px}');
HTML.push('.le:first-child{background:rgba(255,215,0,.15);border:1px solid rgba(255,215,0,.3)}.le:nth-child(2){background:rgba(192,192,192,.1)}.le:nth-child(3){background:rgba(205,127,50,.1)}');
HTML.push('.lr{font-weight:700;margin-right:10px;min-width:30px}.lm{flex:1}.lv{color:#ffd700;font-weight:700}');
HTML.push('.inp{background:rgba(255,255,255,.1);border:2px solid rgba(255,255,255,.2);border-radius:10px;padding:12px 16px;color:#fff;font-size:16px;width:100%;margin:8px 0;outline:none}.inp:focus{border-color:#4facfe}');
HTML.push('.tr{display:flex;gap:5px;margin-bottom:15px}');
HTML.push('.tb{flex:1;padding:10px;border:none;border-radius:10px;background:rgba(255,255,255,.1);color:#fff;cursor:pointer;font-size:13px;font-weight:700}.tb.v{background:linear-gradient(135deg,#667eea,#764ba2)}');
HTML.push('.sd{text-align:center;padding:5px;font-size:16px;background:rgba(255,255,255,.05);border-radius:10px;margin:5px 0}');
HTML.push('.ii,.fi{background:rgba(255,255,255,.08);border-radius:12px;padding:12px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:5px}');
HTML.push('.be{background:linear-gradient(135deg,#00b09b,#96c93d);border:none;color:#fff;padding:8px 14px;border-radius:8px;cursor:pointer;font-size:13px;font-weight:700}.be.eq{background:linear-gradient(135deg,#ffd700,#ffaa00)}');
HTML.push('.fn{flex:1}.fm{font-weight:700;font-size:15px}.fd{font-size:11px;color:#aaa}');
HTML.push('.fb{border:none;color:#fff;padding:7px 14px;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;margin-left:5px}.fba{background:#2ed573}.fbr{background:#ff4757}.fbd{background:#ff6348}');
HTML.push('.ib{text-align:center;background:rgba(255,255,255,.1);border-radius:12px;padding:15px;margin-bottom:15px}.ib .iv{font-size:28px;font-weight:700;color:#ffd700;letter-spacing:5px}.ib p{font-size:12px;color:#aaa;margin-top:5px}');
HTML.push('.nt{position:fixed;top:20px;left:50%;transform:translateX(-50%);padding:12px 24px;border-radius:12px;font-weight:700;z-index:200;display:none;font-size:14px;text-align:center;max-width:90%;background:#2ed573;color:#fff}.nt.er{background:#ff4757}');
HTML.push('@media(max-width:520px){.c{padding:5px}.hd{padding:8px 10px}.hi{font-size:11px}}');
HTML.push('</style></head><body>');
HTML.push('<div id="nt" class="nt"></div>');
HTML.push('<div class="c">');
HTML.push('<div class="hd"><div class="hi">🍎<span id="hA">0</span></div><div class="hi">🪙<span id="hC">0</span></div><div class="hi">🏆<span id="hB">0</span></div><div class="hi">👤<span id="hN">User</span></div><div class="hi">🆔<span id="hI">---</span></div></div>');
HTML.push('<div class="sd" id="sB" style="display:none">🍎<span id="cS">0</span> | 🪙<span id="cC">0</span></div>');
HTML.push('<canvas id="cv"></canvas>');
HTML.push('<div class="go" id="gO"><h2>💀 Игра Окончена!</h2><div class="gs">🍎 <span id="gA">0</span><br>🪙 <span id="gC">0</span><br>🏆 <span id="gB">0</span></div><button class="b bp" onclick="SG()">🔄 Снова</button></div>');
HTML.push('<button class="b bp" id="pB" onclick="SG()">🎮 Играть</button>');
HTML.push('<div class="br"><button class="b bs" onclick="OSh()">🛒 Магазин</button><button class="b bi" onclick="OIn()">🎒 Инвентарь</button></div>');
HTML.push('<div class="br"><button class="b bpr" onclick="OPr()">👤 Профиль</button><button class="b bf" onclick="OFr()">👥 Друзья <span id="fBd"></span></button></div>');
HTML.push('<div style="text-align:center;margin:5px"><button class="b bad" onclick="OAd()">⚙️</button></div>');
HTML.push('<div class="lb"><h2>🏆 Лидеры</h2><div id="lL"></div></div>');
HTML.push('</div>');

// Modals
HTML.push('<div class="mo" id="sM"><div class="md"><h2>🛒 Магазин</h2><div class="tr"><button class="tb v" onclick="ST(\'s\',this)">🎨 Скины</button><button class="tb" onclick="ST(\'u\',this)">⬆️ Улучшения</button></div><div id="sC"></div><button class="mc" onclick="CM(\'sM\')">Закрыть</button></div></div>');
HTML.push('<div class="mo" id="iM"><div class="md"><h2>🎒 Инвентарь</h2><div id="iC"></div><button class="mc" onclick="CM(\'iM\')">Закрыть</button></div></div>');
HTML.push('<div class="mo" id="pM"><div class="md"><h2>👤 Профиль</h2><div class="ib"><div class="iv" id="pI">---</div><p>Ваш ID — дайте друзьям</p></div><label style="font-size:14px;color:#aaa">Имя:</label><input class="inp" id="pN" maxlength="15"><button class="b bp" onclick="SN()">💾 Сохранить</button><button class="mc" onclick="CM(\'pM\')">Закрыть</button></div></div>');
HTML.push('<div class="mo" id="fM"><div class="md"><h2>👥 Друзья</h2><div class="ib"><div class="iv" id="fI">---</div><p>Ваш ID</p></div><div class="tr"><button class="tb v" onclick="FT(\'l\',this)">📋 Список</button><button class="tb" onclick="FT(\'a\',this)">➕ Добавить</button><button class="tb" onclick="FT(\'r\',this)">📩 Заявки <span id="rC"></span></button></div><div id="fC"></div><button class="mc" onclick="CM(\'fM\')">Закрыть</button></div></div>');
HTML.push('<div class="mo" id="aM"><div class="md"><h2>⚙️ Панель</h2><div id="aL"><label style="font-size:14px;color:#aaa">Пароль:</label><input type="password" class="inp" id="aP"><button class="b bp" onclick="AL()">🔓 Войти</button></div><div id="aPn" style="display:none"><label style="color:#aaa">🍎:</label><input type="number" class="inp" id="aAp" min="0"><button class="b bp" onclick="AG(\'addApples\',\'aAp\')" style="font-size:14px;padding:10px">Выдать яблоки</button><label style="color:#aaa;margin-top:10px;display:block">🪙:</label><input type="number" class="inp" id="aCo" min="0"><button class="b bp" onclick="AG(\'addCoins\',\'aCo\')" style="font-size:14px;padding:10px">Выдать монеты</button></div><button class="mc" onclick="CM(\'aM\');document.getElementById(\'aPn\').style.display=\'none\';document.getElementById(\'aL\').style.display=\'block\'">Закрыть</button></div></div>');

// Game Script
HTML.push('<script>');
HTML.push('function X(i){return document.getElementById(i)}');
HTML.push('var S="Loren";');
HTML.push('var DF2={token:"",myId:"",name:"User",coins:0,totalApples:0,bestScore:0,ownedSkins:["default"],equippedSkin:"default",upgrades:{coinX2:0,coinX3:0,appleX2:0,appleX3:0},leaderboard:[{name:"Bros",score:150},{name:"Chuck",score:125},{name:"MrBeast",score:110},{name:"Ded",score:100},{name:"Coin",score:90}]};');
HTML.push('var SK={default:{n:"Standard",h:"🟢",b:["🟩"],p:0,c:"f",d:"Default"},bunny:{n:"Bunny",h:"🐰",b:["⚪"],p:5,c:"c",d:"🐰⚪"},panda:{n:"Panda",h:"🐼",b:["⚫","⚪","⚫","⚪"],p:10,c:"c",d:"🐼⚫⚪"},elephant:{n:"Elephant",h:"🐘",b:["🔴","⚫","🔴","⚫"],p:15,c:"a",d:"15🍎 per game"},dragon:{n:"Dragon",h:"🐲",b:["🟢","🟢","🟢"],p:50,c:"c",d:"🐲🟢"},ghost:{n:"Ghost",h:"👻",b:["🔘","🔘","🔘"],p:85,c:"c",d:"👻🔘"},demon:{n:"Demon",h:"😈",b:["🟣","🟣","🟣"],p:130,c:"c",d:"😈🟣+fx"}};');

HTML.push('function LD(){try{var r=localStorage.getItem(S);if(r){var d=JSON.parse(r);for(var k in DF2)if(d[k]===undefined)d[k]=DF2[k];if(!d.upgrades)d.upgrades={coinX2:0,coinX3:0,appleX2:0,appleX3:0};return d}}catch(e){}return JSON.parse(JSON.stringify(DF2))}');
HTML.push('function SV(){localStorage.setItem(S,JSON.stringify(G))}');
HTML.push('var G=LD();');

HTML.push('function api(p,d){d=d||{};d.token=G.token;return fetch(p,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(d)}).then(function(r){return r.json()}).catch(function(){return{ok:0}})}');

HTML.push('var nT2;function NT(m,e){var el=X("nt");el.textContent=m;el.className="nt"+(e?" er":"");el.style.display="block";clearTimeout(nT2);nT2=setTimeout(function(){el.style.display="none"},2500)}');

HTML.push('var cv=X("cv"),cx=cv.getContext("2d"),GR=20,CL,RW;');
HTML.push('function RZ(){var w=Math.min(innerWidth-10,500),h=Math.min(innerHeight*0.5,500);CL=Math.floor(w/GR);RW=Math.floor(h/GR);cv.width=CL*GR;cv.height=RW*GR}RZ();');

HTML.push('var sn=[],dr={x:1,y:0},nd2={x:1,y:0},ap=null,co2=null,run=0,lp2=null,sc=0,sco=0,sap=0,cTm=null,lt=0,mt=0,SP=120,ps=[],ip2=0,dp=[];');

HTML.push('function UI(){X("hA").textContent=G.totalApples;X("hC").textContent=G.coins;X("hB").textContent=G.bestScore;X("hN").textContent=G.name;X("hI").textContent=G.myId||"---";RL()}');

HTML.push('function INIT(){api("/api/register",{name:G.name}).then(function(r){if(r.ok){G.token=r.token||G.token;G.myId=r.userId;if(r.user){G.coins=Math.max(G.coins,r.user.coins||0);G.totalApples=Math.max(G.totalApples,r.user.totalApples||0);G.bestScore=Math.max(G.bestScore,r.user.bestScore||0);G.name=r.user.name||G.name}SV();api("/api/update",{name:G.name,bestScore:G.bestScore,coins:G.coins,totalApples:G.totalApples})}UI();CSSE();POR()})}');

HTML.push('var ev2;function CSSE(){if(!G.token)return;try{ev2=new EventSource("/api/sse?token="+G.token);ev2.onmessage=function(e){try{var d=JSON.parse(e.data);if(d.type==="friend_request")NT("📩 "+d.fromName);else if(d.type==="friend_accepted")NT("✅ "+d.byName);POR()}catch(e2){}};ev2.onerror=function(){if(ev2)ev2.close();setTimeout(CSSE,5000)}}catch(e){}}');

HTML.push('function POR(){api("/api/friend/requests").then(function(r){if(r.ok){var c=(r.incoming||[]).length;X("rC").textContent=c>0?"("+c+")":"";X("fBd").textContent=c>0?"("+c+")":""}})}');
HTML.push('setInterval(POR,15000);');

HTML.push('function SG(){RZ();var x=Math.floor(CL/2),y=Math.floor(RW/2);sn=[{x:x,y:y},{x:x-1,y:y},{x:x-2,y:y}];ps=sn.map(function(s){return{x:s.x,y:s.y}});dr={x:1,y:0};nd2={x:1,y:0};sc=0;sco=0;sap=0;ap=null;co2=null;dp=[];SAp();run=1;X("gO").style.display="none";X("pB").style.display="none";X("sB").style.display="block";X("cS").textContent="0";X("cC").textContent="0";clearTimeout(cTm);SCo();try{screen.orientation.lock("portrait").catch(function(){})}catch(e){}if(lp2)cancelAnimationFrame(lp2);lt=performance.now();mt=0;lp2=requestAnimationFrame(TK)}');

HTML.push('function SCo(){cTm=setTimeout(function(){if(run){SPCo();SCo()}},(5+Math.random()*5)*1000)}');
HTML.push('function SAp(){var p;do{p={x:Math.floor(Math.random()*CL),y:Math.floor(Math.random()*RW)}}while(sn.some(function(s){return s.x===p.x&&s.y===p.y})||(co2&&co2.x===p.x&&co2.y===p.y));ap=p}');
HTML.push('function SPCo(){var p;do{p={x:Math.floor(Math.random()*CL),y:Math.floor(Math.random()*RW)}}while(sn.some(function(s){return s.x===p.x&&s.y===p.y})||(ap&&ap.x===p.x&&ap.y===p.y));co2=p}');

HTML.push('function TK(n){if(!run)return;var d=n-lt;lt=n;mt+=d;ip2=Math.min(mt/SP,1);if(mt>=SP){mt-=SP;if(mt>SP)mt=0;UPD();ip2=0}DW();lp2=requestAnimationFrame(TK)}');

HTML.push('function UPD(){dr={x:nd2.x,y:nd2.y};ps=sn.map(function(s){return{x:s.x,y:s.y}});var h={x:sn[0].x+dr.x,y:sn[0].y+dr.y};if(h.x<0||h.x>=CL||h.y<0||h.y>=RW){ED();return}if(sn.some(function(s){return s.x===h.x&&s.y===h.y})){ED();return}sn.unshift(h);if(G.equippedSkin==="demon")dp.push({x:h.x*GR+GR/2+(Math.random()-0.5)*10,y:h.y*GR+GR/2+(Math.random()-0.5)*10,l:30,ml:30,vx:(Math.random()-0.5)*2,vy:-Math.random()*2-1,sz:3+Math.random()*4});if(ap&&h.x===ap.x&&h.y===ap.y){var g=1;if(G.upgrades.appleX3)g=3;else if(G.upgrades.appleX2)g=2;sc+=g;sap+=g;X("cS").textContent=sc;SAp();if(sap>=15&&G.ownedSkins.indexOf("elephant")===-1){G.ownedSkins.push("elephant");SV();NT("🐘 Unlocked!")}}else{sn.pop()}if(co2&&h.x===co2.x&&h.y===co2.y){var g2=1;if(G.upgrades.coinX3)g2=3;else if(G.upgrades.coinX2)g2=2;sco+=g2;X("cC").textContent=sco;co2=null}ps=sn.map(function(s){return{x:s.x,y:s.y}})}');

HTML.push('function ED(){run=0;clearTimeout(cTm);cancelAnimationFrame(lp2);G.totalApples+=sap;G.coins+=sco;if(sc>G.bestScore)G.bestScore=sc;ULB(sc);SV();UI();api("/api/update",{name:G.name,bestScore:G.bestScore,coins:G.coins,totalApples:G.totalApples});X("gA").textContent=sap;X("gC").textContent=sco;X("gB").textContent=G.bestScore;X("gO").style.display="block";X("sB").style.display="none";X("pB").style.display="block"}');

HTML.push('function ULB(n){var l=G.leaderboard;var e=l.findIndex(function(x){return x.name===G.name});if(e!==-1){if(n>l[e].score)l[e].score=n}else if(l.length<5||n>l[l.length-1].score)l.push({name:G.name,score:n});l.sort(function(a,b){return b.score-a.score});if(l.length>5)l.length=5}');

HTML.push('function lrp(a,b,t){return a+(b-a)*t}');

HTML.push('function DW(){cx.clearRect(0,0,cv.width,cv.height);cx.strokeStyle="rgba(255,255,255,.03)";cx.lineWidth=1;var i;for(i=0;i<=CL;i++){cx.beginPath();cx.moveTo(i*GR,0);cx.lineTo(i*GR,cv.height);cx.stroke()}for(i=0;i<=RW;i++){cx.beginPath();cx.moveTo(0,i*GR);cx.lineTo(cv.width,i*GR);cx.stroke()}var sk=SK[G.equippedSkin]||SK.default;cx.font=(GR-2)+"px serif";cx.textAlign="center";cx.textBaseline="middle";var isD=G.equippedSkin==="demon",isGh=G.equippedSkin==="ghost";if(isD){for(i=dp.length-1;i>=0;i--){var p=dp[i];p.x+=p.vx;p.y+=p.vy;p.l--;if(p.l<=0){dp.splice(i,1);continue}var a=p.l/p.ml;cx.beginPath();cx.arc(p.x,p.y,p.sz*a,0,Math.PI*2);cx.fillStyle="rgba(155,89,182,"+a*0.6+")";cx.fill()}if(sn.length){var hx=sn[0].x*GR+GR/2,hy=sn[0].y*GR+GR/2;var g=cx.createRadialGradient(hx,hy,2,hx,hy,GR*1.5);g.addColorStop(0,"rgba(155,89,182,.4)");g.addColorStop(1,"rgba(155,89,182,0)");cx.fillStyle=g;cx.fillRect(hx-GR*2,hy-GR*2,GR*4,GR*4)}}for(i=sn.length-1;i>=0;i--){var x,y;if(i<ps.length){x=lrp(ps[i].x,sn[i].x,ip2);y=lrp(ps[i].y,sn[i].y,ip2)}else{x=sn[i].x;y=sn[i].y}var px=x*GR+GR/2,py=y*GR+GR/2;if(isGh)cx.globalAlpha=1-(i/sn.length)*0.6;cx.fillText(i===0?sk.h:sk.b[(i-1)%sk.b.length],px,py);if(isGh)cx.globalAlpha=1}if(ap){var ax=ap.x*GR+GR/2,ay=ap.y*GR+GR/2,pp=1+Math.sin(performance.now()/200)*0.1;cx.save();cx.translate(ax,ay);cx.scale(pp,pp);cx.fillText("🍎",0,0);cx.restore()}if(co2){var cx2=co2.x*GR+GR/2,cy2=co2.y*GR+GR/2,pp2=1+Math.sin(performance.now()/150)*0.15;cx.save();cx.translate(cx2,cy2);cx.scale(pp2,pp2);cx.fillText("🪙",0,0);cx.restore()}}');

// Controls
HTML.push('document.addEventListener("keydown",function(e){switch(e.key){case"ArrowUp":case"w":case"W":if(dr.y!==1)nd2={x:0,y:-1};e.preventDefault();break;case"ArrowDown":case"s":case"S":if(dr.y!==-1)nd2={x:0,y:1};e.preventDefault();break;case"ArrowLeft":case"a":case"A":if(dr.x!==1)nd2={x:-1,y:0};e.preventDefault();break;case"ArrowRight":case"d":case"D":if(dr.x!==-1)nd2={x:1,y:0};e.preventDefault();break}});');
HTML.push('var tX=0,tY=0,tc=0;');
HTML.push('cv.addEventListener("touchstart",function(e){e.preventDefault();tc=1;tX=e.touches[0].clientX;tY=e.touches[0].clientY},{passive:false});');
HTML.push('cv.addEventListener("touchmove",function(e){e.preventDefault()},{passive:false});');
HTML.push('cv.addEventListener("touchend",function(e){e.preventDefault();if(!tc)return;tc=0;var dx=e.changedTouches[0].clientX-tX,dy=e.changedTouches[0].clientY-tY;if(Math.max(Math.abs(dx),Math.abs(dy))<10)return;if(Math.abs(dx)>Math.abs(dy)){if(dx>0&&dr.x!==-1)nd2={x:1,y:0};else if(dx<0&&dr.x!==1)nd2={x:-1,y:0}}else{if(dy>0&&dr.y!==-1)nd2={x:0,y:1};else if(dy<0&&dr.y!==1)nd2={x:0,y:-1}}},{passive:false});');
HTML.push('document.addEventListener("touchstart",function(e){if(!run)return;tX=e.touches[0].clientX;tY=e.touches[0].clientY;tc=1},{passive:true});');
HTML.push('document.addEventListener("touchend",function(e){if(!run||!tc)return;tc=0;var dx=e.changedTouches[0].clientX-tX,dy=e.changedTouches[0].clientY-tY;if(Math.max(Math.abs(dx),Math.abs(dy))<20)return;if(Math.abs(dx)>Math.abs(dy)){if(dx>0&&dr.x!==-1)nd2={x:1,y:0};else if(dx<0&&dr.x!==1)nd2={x:-1,y:0}}else{if(dy>0&&dr.y!==-1)nd2={x:0,y:1};else if(dy<0&&dr.y!==1)nd2={x:0,y:-1}}},{passive:true});');
HTML.push('document.body.addEventListener("touchmove",function(e){if(run)e.preventDefault()},{passive:false});');

// Shop
HTML.push('var stc="s";');
HTML.push('function OSh(){X("sM").classList.add("v");ST("s",document.querySelector("#sM .tb"))}');
HTML.push('function ST(t,b){stc=t;var all=document.querySelectorAll("#sM .tb");for(var i=0;i<all.length;i++)all[i].classList.remove("v");if(b)b.classList.add("v");RS2()}');
HTML.push('function RS2(){var c=X("sC");if(stc==="s"){var h="";var keys=Object.keys(SK);for(var k=0;k<keys.length;k++){var id=keys[k];if(id==="default")continue;var s=SK[id];var o=G.ownedSkins.indexOf(id)!==-1;var pt="",cb=0;if(s.c==="c"){pt=s.p+" 🪙";cb=G.coins>=s.p}else{pt=s.p+"🍎/game"}h+="<div class=\\"si\\"><div class=\\"sn\\"><h3>"+s.h+" "+s.n+"</h3><p>"+s.d+"</p></div>"+(o?"<button class=\\"bb ow\\" disabled>✅</button>":(s.c!=="c"?"<button class=\\"bb\\" disabled>"+pt+"</button>":"<button class=\\"bb\\" "+(cb?"":"disabled")+" onclick=\\"BS2(\'"+id+"\')\\">"+ pt+"</button>"))+"</div>"}c.innerHTML=h}else{var u=[{id:"coinX2",n:"×2 Coins",p:25},{id:"appleX2",n:"×2 Apples",p:15},{id:"coinX3",n:"×3 Coins",p:75},{id:"appleX3",n:"×3 Apples",p:30}];var h2="";for(var j=0;j<u.length;j++){var x=u[j];var o2=G.upgrades[x.id];var cb2=G.coins>=x.p;h2+="<div class=\\"si\\"><div class=\\"sn\\"><h3>"+x.n+"</h3></div>"+(o2?"<button class=\\"bb ow\\" disabled>✅</button>":"<button class=\\"bb\\" "+(cb2?"":"disabled")+" onclick=\\"BU2(\'"+x.id+"\',"+x.p+")\\">"+ x.p+"🪙</button>")+"</div>"}c.innerHTML=h2}}');

HTML.push('function BS2(id){var s=SK[id];if(!s||G.ownedSkins.indexOf(id)!==-1)return;if(s.c==="c"&&G.coins>=s.p){G.coins-=s.p;G.ownedSkins.push(id);SV();UI();RS2();NT(s.h+" Bought!");api("/api/update",{coins:G.coins})}}');
HTML.push('function BU2(id,p){if(G.upgrades[id]||G.coins<p)return;G.coins-=p;G.upgrades[id]=1;if(id==="coinX3")G.upgrades.coinX2=1;if(id==="appleX3")G.upgrades.appleX2=1;SV();UI();RS2();NT("⬆️ Bought!");api("/api/update",{coins:G.coins})}');

// Inventory
HTML.push('function OIn(){X("iM").classList.add("v");RI2()}');
HTML.push('function RI2(){var h="";for(var i=0;i<G.ownedSkins.length;i++){var id=G.ownedSkins[i];var s=SK[id];if(!s)continue;var e=G.equippedSkin===id;h+="<div class=\\"ii\\"><div><b>"+s.h+" "+s.n+"</b><br><span style=\\"font-size:12px;color:#aaa\\">"+s.d+"</span></div><button class=\\"be "+(e?"eq":"")+ "\\" onclick=\\"ES2(\'"+id+"\')\\">"+(e?"⭐":"👕")+"</button></div>"}X("iC").innerHTML=h}');
HTML.push('function ES2(id){if(G.ownedSkins.indexOf(id)===-1)return;G.equippedSkin=id;SV();RI2()}');

// Profile
HTML.push('function OPr(){X("pM").classList.add("v");X("pN").value=G.name;X("pI").textContent=G.myId||"---"}');
HTML.push('function SN(){var n=X("pN").value.trim();if(n.length>0&&n.length<=15){G.name=n;SV();UI();CM("pM");NT("✅ Saved!");api("/api/update",{name:n})}}');

// Friends
HTML.push('var ftc="l";');
HTML.push('function OFr(){X("fM").classList.add("v");X("fI").textContent=G.myId||"---";FT("l",document.querySelector("#fM .tb"));POR()}');
HTML.push('function FT(t,b){ftc=t;var all=document.querySelectorAll("#fM .tb");for(var i=0;i<all.length;i++)all[i].classList.remove("v");if(b)b.classList.add("v");RF2()}');
HTML.push('function RF2(){var c=X("fC");c.innerHTML="<p style=\\"text-align:center;color:#aaa;padding:20px\\">Loading...</p>";if(ftc==="l"){api("/api/friend/list").then(function(r){if(!r.ok||!r.friends||!r.friends.length){c.innerHTML="<p style=\\"text-align:center;color:#aaa;padding:20px\\">No friends yet</p>";return}var h="";for(var i=0;i<r.friends.length;i++){var f=r.friends[i];h+="<div class=\\"fi\\"><div class=\\"fn\\"><div class=\\"fm\\">"+f.name+"</div><div class=\\"fd\\">ID:"+f.id+" | 🏆"+f.bestScore+"</div></div><button class=\\"fb fbd\\" onclick=\\"RMF2(\'"+f.id+"\')\\" >❌</button></div>"}c.innerHTML=h})}else if(ftc==="a"){c.innerHTML="<div style=\\"text-align:center;padding:10px\\"><p style=\\"color:#aaa;margin-bottom:10px\\">Enter 6-digit ID:</p><input class=\\"inp\\" id=\\"aFI\\" maxlength=\\"6\\" placeholder=\\"000000\\" style=\\"text-align:center;font-size:24px;letter-spacing:5px\\"><div id=\\"fR\\" style=\\"margin:10px 0\\"></div><button class=\\"b bp\\" onclick=\\"SFR2()\\" style=\\"font-size:16px\\">📩 Send</button></div>";X("aFI").addEventListener("input",function(){var v=X("aFI").value.trim();var rd=X("fR");if(v.length===6&&/^[0-9]{6}$/.test(v)){api("/api/friend/find",{targetId:v}).then(function(r){rd.innerHTML=r.ok?"<p style=\\"color:#2ed573\\">✅ "+r.user.name+"</p>":"<p style=\\"color:#ff4757\\">❌ Not found</p>"})}else{rd.innerHTML=""}})}else{api("/api/friend/requests").then(function(r){if(!r.ok){c.innerHTML="<p style=\\"color:#aaa;text-align:center\\">Error</p>";return}var h="";if(r.incoming&&r.incoming.length){h+="<h3 style=\\"font-size:14px;color:#aaa;margin-bottom:8px\\">📩 Incoming:</h3>";for(var i=0;i<r.incoming.length;i++){var x=r.incoming[i];h+="<div class=\\"fi\\"><div class=\\"fn\\"><div class=\\"fm\\">"+x.fromName+"</div><div class=\\"fd\\">ID:"+x.from+"</div></div><div><button class=\\"fb fba\\" onclick=\\"ACR2(\'"+x.id+"\')\\" >✅</button><button class=\\"fb fbr\\" onclick=\\"RJR2(\'"+x.id+"\')\\" >❌</button></div></div>"}}if(r.outgoing&&r.outgoing.length){h+="<h3 style=\\"font-size:14px;color:#aaa;margin:12px 0 8px\\">📤 Sent:</h3>";for(var j=0;j<r.outgoing.length;j++){var y=r.outgoing[j];h+="<div class=\\"fi\\"><div class=\\"fn\\"><div class=\\"fm\\">"+y.toName+"</div><div class=\\"fd\\">ID:"+y.to+"</div></div><button class=\\"fb fbr\\" onclick=\\"CNR2(\'"+y.id+"\')\\" >🗑</button></div>"}}if(!h)h="<p style=\\"text-align:center;color:#aaa;padding:20px\\">No requests</p>";c.innerHTML=h})}}');

HTML.push('function SFR2(){var v=X("aFI").value.trim();if(v.length!==6){NT("Enter ID!",1);return}if(v===G.myId){NT("Cannot add self!",1);return}api("/api/friend/request",{targetId:v}).then(function(r){if(r.ok){NT("📩 Sent!");X("aFI").value="";X("fR").innerHTML=""}else{NT(r.error||"Error",1)}})}');
HTML.push('function ACR2(id){api("/api/friend/accept",{requestId:id}).then(function(r){if(r.ok){NT("✅ Accepted!");RF2();POR()}else{NT(r.error,1)}})}');
HTML.push('function RJR2(id){api("/api/friend/reject",{requestId:id}).then(function(){NT("❌ Rejected");RF2();POR()})}');
HTML.push('function CNR2(id){api("/api/friend/cancel",{requestId:id}).then(function(){NT("🗑 Cancelled");RF2()})}');
HTML.push('function RMF2(id){if(!confirm("Remove friend?"))return;api("/api/friend/remove",{friendId:id}).then(function(){NT("Removed");RF2()})}');

// Admin
HTML.push('function OAd(){X("aM").classList.add("v");X("aP").value="";X("aL").style.display="block";X("aPn").style.display="none"}');
HTML.push('function AL(){if(X("aP").value==="br123"){X("aL").style.display="none";X("aPn").style.display="block"}else{NT("Wrong!",1)}}');
HTML.push('function AG(act,inp){var a=parseInt(X(inp).value)||0;if(a>0){api("/api/admin",{password:"br123",action:act,amount:a}).then(function(r){if(r.ok&&r.user){G.coins=r.user.coins;G.totalApples=r.user.totalApples;SV();UI();X(inp).value="";NT("✅ Done!")}else{NT(r.error||"Error",1)}})}}');

// Modal close
HTML.push('function CM(id){X(id).classList.remove("v")}');
HTML.push('var mos=document.querySelectorAll(".mo");for(var mi=0;mi<mos.length;mi++){mos[mi].addEventListener("click",function(e){if(e.target===this)this.classList.remove("v")})}');

// Leaderboard
HTML.push('function RL(){var l=G.leaderboard,m=["🥇","🥈","🥉","4️⃣","5️⃣"];var h="";for(var i=0;i<l.length;i++){h+="<div class=\\"le\\"><span class=\\"lr\\">"+m[i]+"</span><span class=\\"lm\\">"+l[i].name+"</span><span class=\\"lv\\">"+l[i].score+" 🍎</span></div>"}X("lL").innerHTML=h}');

// Init screen
HTML.push('function DI2(){cx.fillStyle="#1a1a2e";cx.fillRect(0,0,cv.width,cv.height);cx.font="40px serif";cx.textAlign="center";cx.textBaseline="middle";cx.fillText("🐍",cv.width/2,cv.height/2-20);cx.font="16px sans-serif";cx.fillStyle="#aaa";cx.fillText("Press Play",cv.width/2,cv.height/2+30)}');
HTML.push('DI2();');
HTML.push('window.addEventListener("resize",function(){if(!run){RZ();DI2()}});');
HTML.push('INIT();');

HTML.push('</script></body></html>');

var FULL_HTML = HTML.join("\n");

var server = http.createServer(function (req, res) {
  var url = new URL(req.url, "http://localhost:" + PORT);
  var p = url.pathname;

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(200);
    res.end();
    return;
  }

  if (p === "/api/sse" && req.method === "GET") {
    var token = url.searchParams.get("token");
    var uid = db.tokens[token];
    if (!uid) {
      res.writeHead(401);
      res.end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write('data:{"type":"connected"}\n\n');
    if (!sse[uid]) sse[uid] = [];
    sse[uid].push(res);
    var ka = setInterval(function () {
      try {
        res.write(":ka\n\n");
      } catch (e) {
        clearInterval(ka);
      }
    }, 30000);
    req.on("close", function () {
      clearInterval(ka);
      if (sse[uid])
        sse[uid] = sse[uid].filter(function (r) {
          return r !== res;
        });
    });
    return;
  }

  if (p.startsWith("/api/") && req.method === "POST") {
    var body = "";
    req.on("data", function (c) {
      body += c;
    });
    req.on("end", function () {
      var d = {};
      try {
        d = JSON.parse(body);
      } catch (e) {}
      hAPI(req, res, p, d);
    });
    return;
  }

  if (p === "/" || p === "/index.html") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(FULL_HTML);
    return;
  }

  res.writeHead(404);
  res.end("404");
});

server.listen(PORT, "0.0.0.0", function () {
  console.log("Snake server running on port " + PORT);
});

process.on("SIGINT", function () {
  sDB();
  process.exit();
});
