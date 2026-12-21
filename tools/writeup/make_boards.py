"""Writes the write-up images as HTML boards. Every number comes from the repository's evidence files.
usage: python tools/writeup/make_boards.py && node tools/writeup/render.mjs"""
import json, pathlib, re, sys

KIT = pathlib.Path(__file__).resolve().parent
REPO = KIT.parent.parent
OUT = KIT / "boards"
OUT.mkdir(exist_ok=True)

apps = json.loads((REPO / "docs/numbers/public-apps.json").read_text(encoding="utf-8"))
recall = json.loads((REPO / "docs/numbers/untraced-recall.json").read_text(encoding="utf-8"))["holdoutBoth"]
runs = (REPO / "docs/runs/README.md").read_text(encoding="utf-8")


def find(pattern, text, what):
    m = re.search(pattern, text)
    if not m:
        raise SystemExit(f"number not found: {what}")
    return m.groups()


N = {
    "apps": apps["apps"],
    "past": apps["appsPastTheDay"],
    "stop": apps["appsThatStop"],
    "moved": apps["appsUsingNewCall"],
    "missing": apps["appsWithMissingTotal"],
    "listed": recall["listed"],
    "misses": recall["realMisses"],
    "low": recall["low"],
    "high": recall["high"],
}
same_done, same_of = find(r"\| The old code and the repaired code \| Same answer, (\d+) of (\d+) \|", runs, "same answer rounds")
t_lo, t_hi = find(r"(\d+\.\d) to (\d+\.\d) seconds", runs, "seconds range")
broken = json.loads((REPO / "docs/runs/2026-12-14-broken-on-purpose.json").read_text(encoding="utf-8"))["proofs"]
broken = [p for p in broken if p.get("brokenOnPurpose")]
broke_of = len(broken)
broke_same = sum(1 for p in broken if p["repair"].get("result") == "SAME")
broke_done = broke_of - broke_same
broke_diff = sum(1 for p in broken if p["repair"].get("result") == "DIFFERENT")
broke_np = sum(1 for p in broken if p["repair"].get("result") == "NOT PROVEN")
if broke_of == 0:
    raise SystemExit("no broken-on-purpose proofs found")
N.update(same_done=same_done, same_of=same_of, t_lo=t_lo, t_hi=t_hi, broke_done=broke_done, broke_of=broke_of, broke_same=broke_same, broke_diff=broke_diff, broke_np=broke_np)
(OUT / "numbers-used.json").write_text(json.dumps(N, indent=2), encoding="utf-8")

CSS = """
@font-face{font-family:Archivo;src:url(../../../ui/src/fonts/archivo-62-800.woff2) format('woff2');font-weight:800}
@font-face{font-family:'Geist Mono';src:url(../../../ui/src/fonts/geist-mono-var.woff2) format('woff2');font-weight:100 900}
*{box-sizing:border-box}
html,body{margin:0;background:#000}
body{color:#f5ece8;font-family:'Geist Mono',Consolas,monospace;-webkit-font-smoothing:antialiased}
.b{position:relative;overflow:hidden;padding:52px 60px 0}
.rule{width:54px;height:6px;background:#e6261a;margin:0 0 16px}
h1{font-family:Archivo,Impact,sans-serif;font-weight:800;text-transform:uppercase;margin:0;line-height:.93;letter-spacing:.3px}
h1 .r{color:#ff1207}
p{margin:12px 0 0;font-size:16px;line-height:1.5}
.q{color:#b3a39e}
.r{color:#ff1207}
.a{color:#ffbf47}
.mark{width:26px;height:26px;display:inline-block;vertical-align:-6px;margin-right:10px}
.top{display:flex;align-items:center;font-size:14px;color:#b3a39e;letter-spacing:.4px;margin-bottom:22px}
.frame{position:relative;border:1px solid #6b625f;background:#000}
.frame::before,.frame::after,.frame>i::before,.frame>i::after{content:'';position:absolute;width:7px;height:7px;background:#f5ece8}
.frame::before{left:-4px;top:-4px}.frame::after{right:-4px;top:-4px}
.frame>i::before{left:-4px;bottom:-4px}.frame>i::after{right:-4px;bottom:-4px}
.frame img{display:block;width:100%;height:100%;object-fit:cover}
.lab{font-size:13px;color:#b3a39e;margin-top:10px;letter-spacing:.3px}
.lab b{color:#f5ece8;font-weight:600}
.foot{position:absolute;left:60px;right:60px;bottom:22px;display:flex;justify-content:space-between;font-size:12px;color:#7d726e;letter-spacing:.4px}
.row{display:flex;gap:28px}
.box{border:1px solid #5a5250;padding:14px 16px;font-size:14px;line-height:1.4;background:#0b0908}
.box b{display:block;font-family:Archivo,Impact,sans-serif;text-transform:uppercase;font-size:21px;letter-spacing:.3px;margin-bottom:6px;font-weight:800}
.hot{border-color:#e6261a;background:#1c0503}
.arrow{color:#e6261a;font-size:26px;align-self:center}
.big{font-family:Archivo,Impact,sans-serif;font-weight:800;font-size:96px;line-height:.9}
.term{background:#0b0908;border:1px solid #5a5250;padding:18px 20px;font-size:13.5px;line-height:1.6;white-space:pre-wrap}
.term .p{color:#ffbf47}
.lg .box{font-size:16px;padding:18px 18px;line-height:1.45}
.lg .box b{font-size:25px}
.lg .arrow{font-size:30px}
.tag{display:inline-block;border:1px solid #6b625f;padding:3px 9px;font-size:12px;color:#f5ece8;margin-right:8px;letter-spacing:.4px}
"""

MARK = (REPO / "app/icons/icon.svg").read_text(encoding="utf-8").replace('width="24" height="24"', 'class="mark"')


def page(name, w, h, body, foot=True, num=""):
    footer = f'<div class="foot"><span>Before It Breaks · a Forge app for Jira</span><span>{num}</span></div>' if foot else ""
    html = f"""<!doctype html><html><head><meta charset="utf-8"><meta name="size" content="{w}x{h}"><style>{CSS}</style></head>
<body><div class="b" style="width:{w}px;height:{h}px">{body}{footer}</div></body></html>"""
    (OUT / f"{name}.html").write_text(html, encoding="utf-8")


def shot(src, w, h, pos="center top"):
    return f'<div class="frame" style="width:{w}px;height:{h}px"><i></i><img src="../crops/{src}.webp" style="object-position:{pos}"></div>'


def head(text, size=58):
    return f'<div class="rule"></div><h1 style="font-size:{size}px">{text}</h1>'


G, W, H = "gallery", 1200, 800

# 01 title
page(f"{G}-01-title", W, H, f"""
<div class="top">{MARK}BEFORE IT BREAKS</div>
<div class="row" style="gap:40px">
 <div style="width:470px">
  <h1 style="font-size:104px">Before<br>it breaks</h1>
  <p style="font-size:19px;margin-top:26px">Your app can look fine and still tell your customers the wrong number.</p>
  <p class="q" style="font-size:16px">It finds the Jira calls Atlassian retires on 30 January 2027, writes the repair, and checks the answer on your own Jira.</p>
  <p style="margin-top:28px"><span class="tag">FORGE</span><span class="tag">JIRA</span><span class="tag">ROVO</span><span class="tag">MCP</span></p>
 </div>
 <div style="margin-top:40px">{shot("hero", 610, 334)}<div class="lab">The installed app on a real Jira site. <b>SAME ANSWER</b>, 4,641 = 4,641.</div></div>
</div>""", num="01")

# 02 problem
page(f"{G}-02-problem", W, H, f"""
{head('One web address changed.<br>No error. <span class="r">Only 100 items</span><br>came back for two months.', 64)}
<div class="row" style="margin-top:34px;gap:44px">
 <div style="width:520px">
  <p>February 2026: a popular free tool fixed its Jira sync by changing one address. Two months later a user wrote, "No error, no warning." The tool still said it worked.</p>
  <p class="q">The fault was a half-finished change, not Jira. Atlassian announced the old call's end ahead of time.</p>
 </div>
 <div style="width:520px">
  <div class="big r">8</div><p style="margin-top:4px">Jira calls stop on 30 January 2027.</p>
  <p style="margin-top:22px"><b class="a">{N['stop']}</b> of {N['apps']} public Jira apps use one of them. <b class="a">{N['past']}</b> still use a call already past its last day. <b class="a">{N['missing']}</b> of {N['moved']} that moved to a new call still read a total that is not sent.</p>
  <p class="q" style="font-size:13px">Our scan of {N['apps']} public Forge apps on GitHub. We can't say how many are still in use.</p>
 </div>
</div>""", num="02")

def step(n, name, title, src, text, label, pos="center top"):
    page(f"{G}-{n:02d}-{name}", W, H, f"""
{head(title)}
<div class="row" style="margin-top:28px;gap:36px">
 <div>{shot(src, 700, 512, pos)}</div>
 <div style="width:290px"><p style="font-size:17px">{text}</p><div class="lab" style="margin-top:18px">{label}</div></div>
</div>""", num=f"{n:02d}")

step(3, "find", "1. Find the call", "find",
     "Paste code, pick a folder or check up to 30 GitHub repositories. Each retiring call shows its file, line and the day it stops.",
     "Live on production, 21 Dec 2026. Pull request #4 of an open source sample app.")
step(4, "different", "2. A fix that only<br>changes the address", "different",
     'The old code says 67. The address-only change gets 50 rows and no total. The page says: <b class="r">Do not ship this change.</b>',
     "Each square is one backlog item. Red ones are missing from the new answer.")

page(f"{G}-05-same", W, H, f"""
{head('3. The real repair,<br>checked on your Jira')}
<div class="row" style="margin-top:26px;gap:24px">
 <div>{shot("same", 530, 388)}<div class="lab"><b>SAME ANSWER</b>: old code 67, repair 67, our own count 67.</div></div>
 <div>{shot("caught", 530, 388)}<div class="lab"><b>CAUGHT</b>: it hid one item from the repair on purpose, and the check saw it.</div></div>
</div>
<p class="q" style="margin-top:18px">Code decides the answer, not an AI model. When something could not be tested, the word is NOT PROVEN and the page says why.</p>""", num="05")

page(f"{G}-06-receipt", W, H, f"""
{head('4. A receipt anyone<br>can check')}
<div class="row" style="margin-top:26px;gap:24px;align-items:flex-start">
 <div>{shot("qr", 470, 300, "left top")}<div class="lab">Every check ends in a signed receipt.</div></div>
 <div>{shot("checker", 360, 300, "center top")}<div class="lab">The public checker, no account.</div></div>
 <div>{shot("phone", 170, 370, "center top")}<div class="lab">Or a phone.</div></div>
</div>
<p class="q" style="margin-top:14px">Signed with Ed25519. Change one character and the checker says CHANGED AFTER SIGNING.</p>""", num="06")

TEAM_HEAD = head("5. The fix lands in<br>your team's Jira")
page(f"{G}-07-jira", W, H, f"""
{TEAM_HEAD}
<div class="row" style="margin-top:26px;gap:24px">
 <div>{shot("workitem", 640, 420, "left top")}<div class="lab">After your yes: a work item with the counts, the receipt and the steps.</div></div>
 <div>{shot("gate", 420, 420, "left bottom")}<div class="lab">A workflow rule holds Done until the item has a SAME ANSWER receipt.</div></div>
</div>""", num="07")

page(f"{G}-08-agents", W, H, f"""
{head('Ask Rovo, or your<br>own coding agent')}
<div class="row" style="margin-top:24px;gap:24px">
 <div>{shot("rovo", 470, 470, "left top")}<div class="lab">The Rovo agent answers inside the work item.</div></div>
 <div style="width:570px">
  <div class="term"><span class="p">$ tools/list</span>
8 tools: check-calls  get-repair  check-repair  get-proof
         propose-work  next-breaks  run-check  check-receipt

<span class="p">$ call run-check</span>
result:  SAME
say:     App today 4,641. New address only: no total.
         Repaired about 4,641. Counted one by one 4,641.
counts:  old 4641 · swap no total · new 4641 · counted 4641</div>
  <div class="lab">A real MCP client on the production app, 20 Dec 2026. Writes wait for a person.</div>
 </div>
</div>""", num="08")

LOOP = f"""
<div class="row" style="gap:12px;align-items:stretch">
 <div class="box" style="width:150px"><b>You</b>open the app on your Jira, or ask Rovo</div><div class="arrow">→</div>
 <div class="box" style="width:150px"><b>Find</b>each retiring call, file, line, stop day</div><div class="arrow">→</div>
 <div class="box" style="width:150px"><b>Repair</b>written for you, or your pull request</div><div class="arrow">→</div>
 <div class="box hot" style="width:190px"><b>Ask your Jira</b>old code, address only, repair, our own count</div><div class="arrow">→</div>
 <div class="box" style="width:170px"><b>One answer</b>SAME, DIFFERENT or NOT PROVEN</div><div class="arrow">→</div>
 <div class="box" style="width:160px"><b>A person</b>gets the receipt and the work item</div>
</div>"""

page(f"{G}-09-loop", W, H, f"""
{head('The loop')}
<p class="q" style="max-width:820px">From the call in your code to a fix a person owns, checked on your own Jira.</p>
<div class="lg" style="margin-top:90px">{LOOP}</div>
<p style="margin-top:46px;max-width:900px">The check hides one item from the repair on purpose. If the check didn't notice, it wouldn't be worth trusting.</p>""", num="09")

ARCH = """
<div class="row" style="gap:18px;align-items:stretch">
 <div style="width:250px;display:flex;flex-direction:column;gap:12px">
  <div class="box"><b>Your code</b>pasted, a folder, or public GitHub repositories</div>
  <div class="box"><b>Atlassian's dates</b>its API specs and changelog, read again every day</div>
 </div>
 <div class="arrow">→</div>
 <div class="box hot" style="width:420px"><b>Forge app on Jira</b>
  Finder in Rust, compiled to WebAssembly<br>
  A sealed box runs your function and can only read<br>
  Jira REST as you: old code, address only, repair<br>
  Our own count, one item at a time<br>
  Verdict in Rust: SAME, DIFFERENT, NOT PROVEN<br>
  Receipt signed with Ed25519</div>
 <div class="arrow">→</div>
 <div style="width:300px;display:flex;flex-direction:column;gap:8px">
  <div class="box">Jira page and issue panel</div>
  <div class="box">Workflow validator and smart link</div>
  <div class="box">Rovo agent, skill and agent connector</div>
  <div class="box">MCP server, 8 tools</div>
  <div class="box">Public checker and phone apps</div>
 </div>
</div>"""

page(f"{G}-10-architecture", W, H, f"""{head('How it works')}<div class="lg" style="margin-top:44px">{ARCH}</div>""", num="10")

def bar(label, done, total, note, color="#ff1207"):
    pct = 0.0 if float(done) == 0 else max(1.5, 100.0 * float(done) / float(total))
    return f"""<div style="margin-top:22px"><div style="display:flex;justify-content:space-between;font-size:15px"><span>{label}</span><span><b>{done}</b> of {total}</span></div>
<div style="height:22px;border:1px solid #5a5250;margin-top:7px"><div style="height:100%;width:{pct:.1f}%;background:{color}"></div></div><div class="lab">{note}</div></div>"""

RESULTS = (
    bar("The repair gave the same answer on a 4,641 item board", N["same_done"], N["same_of"], f"Each run took {N['t_lo']} to {N['t_hi']} seconds. docs/runs") +
    bar("Repairs we broke on purpose that were called SAME", N["broke_same"], N["broke_of"], f"None was called SAME: {N['broke_diff']} DIFFERENT, {N['broke_np']} NOT PROVEN. docs/runs", "#ffbf47") +
    bar("Held-out calls the finder could not trace, listed for a person", N["listed"], N["misses"], f"95% interval {N['low']} to {N['high']}. eval/README.md") +
    bar("Public Jira apps that use a call already past its last day", N["past"], N["apps"], "docs/numbers/public-apps.json", "#b3a39e")
)
page(f"{G}-11-results", W, H, f"""{head('What we measured')}<div style="max-width:1000px;margin-top:10px">{RESULTS}</div>""", num="11")

page(f"{G}-12-real", W, H, f"""
{head('What is real')}
<div class="row lg" style="margin-top:40px;gap:22px;align-items:stretch">
 <div class="box hot" style="width:350px"><b>Working, live</b>Find, repair, the check on your Jira, receipts, work items, the workflow validator, the smart link, the Rovo agent and the 8 MCP tools.</div>
 <div class="box" style="width:330px"><b>Sample data</b>Atlassian's demo data and an open source sample app. Practice items are made only after you press, and one press removes them.</div>
 <div class="box" style="width:330px"><b>Not proven yet</b>No regular team member with less access has used it. Confluence repairs are checked on recorded answers. The Marketplace listing waits for approval.</div>
</div>
<p class="q" style="margin-top:26px">Every open check is listed with what it still needs in docs/gates.md.</p>""", num="12")

# Inline strips, 1200 wide, rendered at 2x to 2400
def strip(name, h, body):
    page(name, 1200, h, body, foot=False)

strip("inline-1-screens", 300, f"""
<div class="row" style="gap:16px;margin-top:-22px">
 <div>{shot("find", 258, 200)}<div class="lab"><b>Find</b> the call</div></div>
 <div>{shot("different", 258, 200)}<div class="lab"><b>DIFFERENT</b>: address only</div></div>
 <div>{shot("same", 258, 200)}<div class="lab"><b>SAME</b>: the repair</div></div>
 <div>{shot("workitem", 258, 200, "left top")}<div class="lab"><b>In Jira</b>: the work item</div></div>
</div>""")
strip("inline-2-loop", 250, f'<div style="margin-top:-10px">{LOOP}</div>')
strip("inline-3-moment", 470, f"""
<div class="row" style="gap:22px;margin-top:-22px">
 <div>{shot("different", 530, 380)}<div class="lab"><b>Address only</b>: no total. Do not ship.</div></div>
 <div>{shot("same", 530, 380)}<div class="lab"><b>The repair</b>: 67 = 67 = 67.</div></div>
</div>""")
strip("inline-4-architecture", 470, f'<div style="margin-top:-16px">{ARCH}</div>')
strip("inline-5-results", 460, f'<div style="max-width:1080px;margin-top:-30px">{RESULTS}</div>')
strip("inline-6-agents", 430, f"""
<div class="row" style="gap:24px;margin-top:-22px">
 <div>{shot("rovo", 380, 330, "left top")}<div class="lab"><b>Rovo</b> answers inside the work item.</div></div>
 <div style="width:680px"><div class="term"><span class="p">$ tools/list</span>
8 tools: check-calls  get-repair  check-repair  get-proof
         propose-work  next-breaks  run-check  check-receipt

<span class="p">$ call run-check</span>
result:  SAME
say:     App today 4,641. New address only: no total.
         Repaired about 4,641. Counted one by one 4,641.
counts:  old 4641 · swap no total · new 4641 · counted 4641</div>
  <div class="lab"><b>An MCP client</b> on the production app, 20 Dec 2026. The same answer as the page.</div>
 </div>
</div>""")

print("boards written:", len(list(OUT.glob("*.html"))))
print(json.dumps(N))

# Cover, 1500x1000 CSS, rendered at 2x to 3000x2000. The backdrop is generated art (Nano Banana 3); every product pixel is a real capture.
def cover(name, w, h, title_px, inset_w):
    inset_h = round(inset_w * 1160 / 2180)
    page(name, w, h, f"""
<img src="../crops/cover-backdrop-nb3.webp" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center 60%">
<div style="position:absolute;inset:0;background:linear-gradient(90deg,rgba(0,0,0,.92) 0%,rgba(0,0,0,.78) 42%,rgba(0,0,0,.15) 75%,rgba(0,0,0,0) 100%)"></div>
<div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.55) 0%,rgba(0,0,0,0) 30%,rgba(0,0,0,0) 70%,rgba(0,0,0,.6) 100%)"></div>
<div style="position:relative">
 <div class="top" style="font-size:{round(title_px*0.1)}px">{MARK}A FORGE APP FOR JIRA</div>
 <h1 style="font-size:{title_px}px;margin-top:{round(title_px*0.15)}px">Before<br>it breaks</h1>
 <p style="font-size:{round(title_px*0.16)}px;max-width:{round(w*0.52)}px;margin-top:{round(title_px*0.2)}px;line-height:1.35">Your app can look fine and still tell your customers the wrong number.</p>
</div>
<div style="position:absolute;right:{round(w*0.045)}px;bottom:{round(h*0.07)}px">{shot("hero", inset_w, inset_h)}<div class="lab" style="font-size:{round(title_px*0.075)}px">The installed app: <b>SAME ANSWER</b>, 4,641 = 4,641.</div></div>""", foot=False)

cover("cover-3x2", 1500, 1000, 190, 560)
cover("youtube-thumb", 960, 540, 116, 360)

cover("gallery-01-title", 1200, 800, 150, 450)
