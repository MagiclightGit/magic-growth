"""One public video per invocation. No shell or credentials."""
import ipaddress
import json
import math
import os
import resource
import subprocess
import sys
from urllib.parse import urlsplit

from yt_dlp import YoutubeDL
from yt_dlp.extractor import gen_extractor_classes

LIMIT = 60 * 1024 * 1024
SOURCE_LIMIT = 100 * 1024**2
resource.setrlimit(resource.RLIMIT_FSIZE, (SOURCE_LIMIT,) * 2)
downloading = True


def guard(event, args):
    if downloading and event == 'subprocess.Popen':
        raise PermissionError('Native download only')
    # Check the actual destination after DNS, including redirects and CDN requests.
    if event == 'socket.connect':
        address = args[1]
        if not isinstance(address, tuple) or address[1] != 443:
            raise PermissionError('HTTPS only')
        ip = ipaddress.ip_address(address[0])
        if ip.version == 6 and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        if not ip.is_global or ip.is_multicast or ip.is_reserved:
            raise PermissionError('Not a public address')


sys.addaudithook(guard)


link, start, seconds = sys.argv[1:]
host = '.' + (urlsplit(link).hostname or '')
hosts = ()
if host.endswith('.instagram.com'):
    hosts = ('.instagram.com', '.cdninstagram.com', '.fbcdn.net')
elif host.endswith('.tiktok.com'):
    hosts = ('.tiktok.com', '.tiktokv.com', '.tiktokcdn.com', '.tiktokcdn-us.com',
             '.tiktokcdn-eu.com', '.tiktokv.us', '.tiktokcdn-in.com', '.tiktokcdn-us.net')


def check_url(raw):
    url = urlsplit(raw)
    if (url.scheme != 'https' or not url.hostname or url.username is not None
            or url.port not in (None, 443) or (hosts and not ('.' + url.hostname).endswith(hosts))):
        raise PermissionError('Unexpected video host')


class PublicVideo(YoutubeDL):
    def extract_info(self, url, *args, **kwargs):
        check_url(url)
        if kwargs.get('ie_key', '') and kwargs['ie_key'].lower() == 'generic':
            sys.exit(5)
        return super().extract_info(url, *args, **kwargs)

    def process_ie_result(self, ie_result, *args, **kwargs):
        if (ie_result.get('_type', 'video') not in ('video', 'url', 'url_transparent')
                or ie_result.get('is_live') or ie_result.get('is_upcoming')):
            sys.exit(4)
        return super().process_ie_result(ie_result, *args, **kwargs)

    def urlopen(self, req):
        check_url(req if isinstance(req, str) else req.url)
        return super().urlopen(req)


used = 0
inputs = []


def check_size(progress):
    if used + max(progress.get('downloaded_bytes') or 0, progress.get('total_bytes') or 0) > SOURCE_LIMIT:
        sys.exit(6)


try:
    check_url(link)
    if not any(cls._ENABLED and cls.IE_NAME != 'generic' and cls.suitable(link)
               for cls in gen_extractor_classes()):
        sys.exit(5)
    video = '[protocol~="^(https|m3u8_native|http_dash_segments)$"][height<=?1920][width<=?1920]'
    with PublicVideo({
        'noprogress': True, 'quiet': True, 'no_warnings': True, 'cachedir': False, 'noplaylist': True,
        'allowed_extractors': ['default', '-generic'], 'playlistend': 1,
        'socket_timeout': 15, 'retries': 1, 'extractor_retries': 1,
        'format': f'best{video}/bv{video}+ba{video}/bv{video}',
        'max_filesize': SOURCE_LIMIT, 'fixup': 'never', 'progress_hooks': [check_size],
        'hls_prefer_native': True, 'skip_unavailable_fragments': False, 'fragment_retries': 1,
        'ffmpeg_location': '/nonexistent', 'js_runtimes': {}, 'proxy': '',
    }) as client:
        info = client.extract_info(link, download=False)
        for index, stream in enumerate(info.get('requested_formats') or [info]):
            check_url(stream['url'])
            check_size({'total_bytes': stream.get('filesize')})
            path = f'source{index}'
            if not client.dl(path, stream)[0]:
                sys.exit(2)
            used += os.stat(path).st_size
            check_size({})
            inputs.extend(['-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm,mpegts,flv,avi,aac,mp3,ogg,mpeg,asf',
                           '-threads', '2', '-ss', start, '-i', path])
except Exception:
    sys.exit(2)
downloading = False

# Normalize HEVC and other browser-incompatible MP4s. Do not read external references.
try:
    subprocess.run([
        'ffmpeg', '-nostdin', '-loglevel', 'error', '-xerror', '-filter_threads', '1', *inputs,
        '-t', seconds, '-map', '0:v:0', '-map', '1:a:0' if index else '0:a:0?', '-map_metadata', '-1',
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
