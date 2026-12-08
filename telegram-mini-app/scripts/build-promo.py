"""Build PRUVO's own promotional ad. No third-party or paid impression is implied."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
FONT = next(p for p in [Path('/System/Library/Fonts/Helvetica.ttc'), Path('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')] if p.exists())
slides = [
    ('A little curiosity.', 'A lot to discover.', 'Welcome to PRUVO'),
    ('Make a minute', 'mean something.', 'Explore bite-sized learning tasks'),
    ('Your wallet.', 'Your control.', 'Learn the basics of wallet safety'),
    ('Stay curious.', 'Keep progressing.', 'Build your Knowledge Score'),
    ('Your journey.', 'Your community.', 'Find your place in the curious club'),
    ('Make your', 'next move.', 'Learn. Participate. Progress.')
]
with TemporaryDirectory(prefix='pruvo-promo-') as folder:
    folder = Path(folder)
    for index, (line1, line2, caption) in enumerate(slides):
        img = Image.new('RGB', (720, 960), '#10140d'); d = ImageDraw.Draw(img)
        def text(x,y,value,size,color='#f4f7ed'): d.text((x,y),value,font=ImageFont.truetype(str(FONT),size),fill=color)
        d.rounded_rectangle((40,40,680,920),radius=28,outline='#35432a',width=2)
        text(82,86,'PRUVO.',40);text(82,151,'LEARN SOMETHING NEW',16,'#bdce9d')
        d.rounded_rectangle((82,236,190,344),radius=25,fill='#e2f6b5')
        d.polygon([(136,258),(169,290),(136,322),(103,290)],fill='#283718')
        text(82,402,line1,48);text(82,464,line2,48);text(82,566,caption,24,'#bdce9d')
        for step in range(6):d.rounded_rectangle((82+step*92,754,160+step*92,760),radius=3,fill='#dff5b3' if step<=index else '#34402b')
        text(82,806,'PRUVO promotional advertisement',18,'#a7b295')
        text(82,843,'tPRU has no cash value.',18,'#a7b295')
        img.save(folder/f'{index}.png')
    listing=folder/'frames.txt'
    listing.write_text(''.join(f"file '{folder / str(i)}.png'\nduration {5 if i<5 else 6}\n" for i in range(6))+f"file '{folder / '5.png'}'\n")
    out=ROOT/'public/ads/pruvo-promo.mp4';out.parent.mkdir(exist_ok=True)
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i',str(listing),'-t','31','-vf','fps=24,format=yuv420p','-c:v','libx264','-crf','26','-movflags','+faststart',str(out)],check=True)
    print(out)
