"""Build short original seasonal animation clips; optionally use licensed winter footage.
The winter source is CC BY-SA 4.0; generated artwork is independent.
Run only as a media preparation step, not during app startup.
"""
import json
import math
import os
import random
import subprocess
from pathlib import Path

SEASONS = {
    "spring": ("#aabdb0","#f4ddc5","#e8c8ce","#94b3a2","#648975","#315c49","#e1d0ad"),
    "summer": ("#81afba","#e6dfbb","#a6c5b2","#5c9887","#397c72","#244f49","#e9d8af"),
    "autumn": ("#c2a58a","#efcea0","#dab788","#b48e60","#806746","#405743","#e9ce9c"),
    "winter": ("#8da4b5","#e7dfd4","#cdd8de","#91a9b2","#5d7a84","#294b54","#f3e3c0"),
}
WINTER_URL = "https://upload.wikimedia.org/wikipedia/commons/1/17/Heavy_Snowfall_in_a_Village_in_Bharmour_Region%2C_Chamba_District%2C_Himachal_Pradesh.webm"
WINTER_PAGE = "https://commons.wikimedia.org/wiki/File:Heavy_Snowfall_in_a_Village_in_Bharmour_Region,_Chamba_District,_Himachal_Pradesh.webm"

def scene(season, colors):
    sky, glow, distant, mid, near, front, road = colors
    rng = random.Random(2026 + list(SEASONS).index(season))
    dots = []
    for _ in range(65):
        x, y = rng.uniform(0,360), rng.uniform(0,640)
        r = rng.uniform(.4,2.2)
        color = "#f8fafb" if season == "winter" else "#f0d2d2" if season == "spring" else "#efd49b" if season == "autumn" else "#f9f1d6"
        dots.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}" fill="{color}" opacity="{rng.uniform(.12,.56):.2f}"/>')
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640" viewBox="0 0 360 640">
<defs>
<linearGradient id="sky" x2="0%" y2="100%"><stop stop-color="{sky}"/><stop offset=".76" stop-color="{glow}"/></linearGradient>
<linearGradient id="ridge" x2="0%" y2="100%"><stop stop-color="{near}"/><stop offset="1" stop-color="{front}"/></linearGradient>
<radialGradient id="light"><stop stop-color="#fff7db" stop-opacity=".65"/><stop offset="1" stop-color="#fff7db" stop-opacity="0"/></radialGradient>
</defs>
<rect width="360" height="640" fill="url(#sky)"/>
<circle cx="264" cy="145" r="105" fill="url(#light)"/>
<circle cx="264" cy="145" r="26" fill="{road}" opacity=".92"/>
<path fill="{distant}" d="M0 278L63 210 96 244 161 164 222 245 270 198 360 276V640H0Z"/>
<path fill="{mid}" d="M0 325Q60 260 119 306T238 281T360 244V640H0Z"/>
<path fill="url(#ridge)" d="M0 388Q78 298 149 370T275 344T360 315V640H0Z"/>
<path fill="{front}" d="M0 487Q74 406 170 464T360 403V640H0Z"/>
<path fill="none" stroke="{road}" stroke-opacity=".7" stroke-width="9" stroke-linecap="round" d="M310 405C273 425 293 446 237 464S153 483 201 512S276 549 156 584S70 620 95 640"/>
<path fill="none" stroke="#fff9e8" stroke-opacity=".45" stroke-width="1.4" d="M310 405C273 425 293 446 237 464S153 483 201 512S276 549 156 584S70 620 95 640"/>
<g opacity=".38" fill="{front}"><path d="M32 520l10-33 10 33zM18 548l13-45 13 45zM315 520l13-43 13 43zM339 555l15-52 15 52zM285 561l12-37 12 37z"/></g>
{''.join(dots)}
</svg>'''

def encode(input_path, output, original):
    if original:
        vf = "scale=360:640:force_original_aspect_ratio=increase,crop=360:640,fps=24"
    else:
        vf = "scale=720:1280,zoompan=z='1.04+0.035*(1-cos(2*PI*on/191))':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=192:s=360x640:fps=24"
    subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y","-i",str(input_path),"-t","8","-an","-vf",vf,"-c:v","libx264","-pix_fmt","yuv420p","-profile:v","main","-crf","27","-movflags","+faststart",str(output)], check=True)
    info=json.loads(subprocess.check_output(["ffprobe","-v","error","-show_entries","stream=codec_name,width,height:format=duration,size","-of","json",str(output)]))
    stream=info["streams"][0]
    assert stream["codec_name"]=="h264" and stream["width"]==360 and stream["height"]==640
    assert 7.9 <= float(info["format"]["duration"]) <= 8.1
    assert 1000 < output.stat().st_size < 2500000
    print(output, output.stat().st_size, "bytes")

def main():
    licensed=False
    for season, colors in SEASONS.items():
        poster=Path(f"premium-{season}.svg")
        poster.write_text(scene(season,colors),encoding="utf-8")
        output=Path(f"premium-{season}.mp4")
        if season=="winter" and os.environ.get("PREMIUM_USE_LICENSED_WINTER")=="1":
            try:
                subprocess.run(["curl","--fail","--location","--max-time","25","--user-agent","IcheongTrip/0.6.24 (https://github.com/logincj74-bit/travel-app)",WINTER_URL,"-o","/tmp/icheong-winter.webm"],check=True)
                encode(Path("/tmp/icheong-winter.webm"),output,True)
                licensed=True
                continue
            except Exception as exc:
                print("Licensed source unavailable; using original winter animation:",exc)
        encode(poster,output,False)
    winter_credit=(f'<p>겨울 영상: <a href="{WINTER_PAGE}">Heavy Snowfall in a Village in Bharmour Region</a> — Rajani Gairshail, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. 8초 구간 발췌, 세로 크롭·압축·무음 처리. 이 편집 영상은 동일 라이선스로 제공됩니다.</p>' if licensed else '<p>겨울 영상 역시 이청 Trip 자체 제작 풍경 애니메이션입니다.</p>')
    Path("premium-media-credits.html").write_text('<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>이청 Trip · 영상 출처</title><link rel="stylesheet" href="app.css?v=0.6.1"><link rel="stylesheet" href="premium.css?v=0.6.24"></head><body><main class="shared-screen"><h1>영상 출처</h1><p>봄·여름·가을 배경: 이청 Trip 자체 제작 풍경 일러스트와 카메라 움직임을 사용한 애니메이션입니다.</p>'+winter_credit+'<p>영상은 무음 배경 장식이며 현재 여행지의 실시간 영상이 아닙니다.</p><a class="btn line" href="./">이청 Trip 홈</a></main></body></html>',encoding="utf-8")
    Path("premium-media-status.json").write_text(json.dumps({"winter":"licensed-footage" if licensed else "original-animation","spring":"original-animation","summer":"original-animation","autumn":"original-animation","duration":8,"format":"H.264 MP4"},ensure_ascii=False,indent=2),encoding="utf-8")

if __name__ == "__main__":
    main()
