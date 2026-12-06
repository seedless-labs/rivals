#!/usr/bin/env bash
# Renders the 15s answer card from live on-chain numbers and prepends it to both videos.
# Usage: bash scripts/video-open.sh   (run npm run traction:devnet first)
set -euo pipefail
cd "$(dirname "$0")/.."
T=web/public/traction.devnet.json
W=$(mktemp -d)
FONT=/System/Library/Fonts/HelveticaNeue.ttc
num() { node -e "const t=require('./$T');const f=n=>n.toLocaleString('en-US',{maximumFractionDigits:2});console.log($1)"; }
# cards are drawn as svg -> png with sharp (this ffmpeg build has no drawtext). SHARP=path/to/node_modules/sharp
node --input-type=module -e "
import { createRequire } from 'node:module';
const sharp = createRequire(import.meta.url)(process.env.SHARP ?? 'sharp');
const t = JSON.parse((await import('node:fs')).readFileSync('$T', 'utf8'));
const f = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const cards = [
  ['prediction markets only list what', 'someone is trusted to settle.', '', 'so only the big questions get one.'],
  ['rivals settles from public data.', '', 'no single resolver: two reads must agree,', 'a bonded dispute window,', 'rules proven in lean.'],
  ['live on the pm-amm, solana devnet', '', f(t.trades) + ' trades · ' + f(t.volume_usdc) + ' usdc volume', f(t.fees_usdc) + ' usdc in fees', f(t.wallets.ours) + ' of the wallets are our own market makers'],
];
for (const [i, lines] of cards.entries()) {
  const y0 = 540 - (lines.length * 84) / 2 + 60;
  const text = lines.map((l, k) => '<text x=\"160\" y=\"' + (y0 + k * 84) + '\">' + l + '</text>').join('');
  const svg = '<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1920\" height=\"1080\"><rect width=\"100%\" height=\"100%\" fill=\"#0b0b0a\"/><g font-family=\"Helvetica Neue, Helvetica\" font-size=\"64\" fill=\"#f2f1ee\">' + text + '</g><text x=\"160\" y=\"960\" font-family=\"Helvetica Neue, Helvetica\" font-size=\"36\" fill=\"#2fbf87\">rivals.seedlesslabs.xyz</text></svg>';
  await sharp(Buffer.from(svg)).png().toFile('$W/' + (i + 1) + '.png');
}
"
for i in 1 2 3; do
  ffmpeg -loglevel error -y -loop 1 -framerate 30 -t 5 -i "$W/$i.png" -f lavfi -t 5 -i anullsrc=r=96000:cl=stereo \
    -vf "fade=t=in:st=0:d=0.3:color=0x0b0b0a,format=yuv420p" -c:v libx264 -c:a aac -ar 96000 -shortest "$W/s$i.mp4"
done
for v in demo tech; do
  [ -f "web/public/$v-cut.mp4" ] || cp "web/public/$v.mp4" "web/public/$v-cut.mp4"
  ffmpeg -loglevel error -y -i "$W/s1.mp4" -i "$W/s2.mp4" -i "$W/s3.mp4" -i "web/public/$v-cut.mp4" \
    -filter_complex "[0:v][0:a][1:v][1:a][2:v][2:a][3:v][3:a]concat=n=4:v=1:a=1[v][a]" -map "[v]" -map "[a]" \
    -c:v libx264 -crf 20 -preset medium -pix_fmt yuv420p -c:a aac -b:a 192k -ar 96000 -movflags +faststart "web/public/$v.mp4"
done
echo "cards: $W"
