"""One public TikTok clip per invocation. No shell, credentials or user config."""
import ipaddress
import json
import math
import os
import resource
import socket
import subprocess
import sys
from urllib.parse import urlsplit

from yt_dlp import YoutubeDL

LIMIT = 60 * 1024 * 1024
resource.setrlimit(resource.RLIMIT_FSIZE, (100 * 1024**2,) * 2)


def guard(event, args):
    # Check the actual destination after DNS, including redirects and CDN requests.
    if event == 'socket.connect':
        address = args[1]
        if not isinstance(address, tuple) or address[1] != 443:
            raise PermissionError('HTTPS only')
        ip = ipaddress.ip_address(address[0])
        if not ip.is_global or ip.is_multicast or ip.is_reserved:
            raise PermissionError('Not a public address')


sys.addaudithook(guard)


class TikTok(YoutubeDL):
    def urlopen(self, req):
        url = urlsplit(req if isinstance(req, str) else req.url)
        if url.scheme != 'https' or not ('.' + (url.hostname or '')).endswith(
            ('.tiktok.com', '.tiktokv.com', '.tiktokcdn.com', '.tiktokcdn-us.com',
             '.tiktokcdn-eu.com', '.tiktokv.us', '.tiktokcdn-in.com', '.tiktokcdn-us.net')
        ):
            raise PermissionError('Unexpected video host')
        return super().urlopen(req)


link, start, seconds = sys.argv[1:]
try:
    with TikTok({
        'noprogress': True, 'quiet': True, 'no_warnings': True, 'cachedir': False, 'noplaylist': True,
        'allowed_extractors': ['TikTok', 'vm[.]tiktok'], 'playlistend': 1,
        'socket_timeout': 15, 'retries': 1, 'extractor_retries': 1,
        'format': 'best[protocol=https][ext=mp4][height<=1920][width<=1920]',
        'outtmpl': 'source.mp4', 'max_filesize': 100 * 1024**2, 'fixup': 'never',
    }) as client:
        client.extract_info(link, download=True)
except Exception:
    sys.exit(2)
if not os.path.isfile('source.mp4'):
    sys.exit(2)

# Normalize HEVC and other browser-incompatible MP4s. Do not read external references.
try:
    subprocess.run([
        'ffmpeg', '-nostdin', '-loglevel', 'error', '-xerror', '-protocol_whitelist', 'file',
        '-threads', '2', '-filter_threads', '1', '-ss', start, '-f', 'mov', '-i', 'source.mp4',
        '-t', seconds, '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1',
        '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264',
        '-threads', '2', '-preset', 'veryfast', '-crf', '20', '-maxrate', '6M',
        '-bufsize', '8M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', 'clip.mp4',
    ], check=True, timeout=160)
    info = json.loads(subprocess.check_output([
        'ffprobe', '-loglevel', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=width,height,duration', '-of', 'json', 'clip.mp4',
    ], timeout=10))['streams'][0]
    duration = float(info['duration'])
    if not math.isfinite(duration) or duration < 1 or os.stat('clip.mp4').st_size > LIMIT:
        sys.exit(3)
    print(json.dumps(dict(width=info['width'], height=info['height'], duration=round(duration, 2))))
except Exception:
    sys.exit(3)
