"""Run with the media-tools Python and FFmpeg, without network or product credentials."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


SCRIPT = Path(__file__).with_name('tiktok.py').resolve()
FIXTURE = '''
from yt_dlp import YoutubeDL
from yt_dlp.networking import Response
import runpy, sys

def extract(self, url, **kwargs):
    formats = [{'url': 'https://media.example/video.mp4', 'vcodec': 'h264', 'acodec': 'aac'}]
    if mode == 'split':
        formats[0]['acodec'] = 'none'
        formats.append({'url': 'https://media.example/audio.m4a', 'acodec': 'aac', 'vcodec': 'none'})
    if mode == 'large':
        formats[0]['filesize'] = 101 * 1024**2
    return self.process_ie_result({'id': 'fixture', 'title': 'fixture', 'formats': formats,
                                   '_type': 'playlist' if mode == 'playlist' else 'video'}, download=False)

def media(self, request):
    file = open(request.url.rsplit('/', 1)[-1], 'rb')
    return Response(file, request.url, {})

YoutubeDL.extract_info = extract
YoutubeDL.urlopen = media
mode = sys.argv.pop(1)
sys.argv.pop(0)
runpy.run_path(sys.argv[0])
'''


class ImportTests(unittest.TestCase):
    def test_media(self):
        with TemporaryDirectory() as cwd:
            for mode, expected in [('split', 0), ('single', 0), ('playlist', 4), ('large', 6)]:
                with self.subTest(mode=mode), TemporaryDirectory(dir=cwd) as directory:
                    if not expected:
                        inputs = ['-f', 'lavfi', '-i', 'color=size=160x120:duration=2',
                                  '-f', 'lavfi', '-i', 'sine=duration=2']
                        outputs = ['-an', 'video.mp4', '-vn', 'audio.m4a'] if mode == 'split' else ['video.mp4']
                        subprocess.run(['ffmpeg', '-loglevel', 'error', *inputs, *outputs], cwd=directory, check=True)
                    result = subprocess.run([sys.executable, '-I', '-c', FIXTURE, mode, SCRIPT,
                                             'https://www.youtube.com/watch?v=BaW_jenozKc', '1', '1'],
                                            cwd=directory, capture_output=True)
                    self.assertEqual(result.returncode, expected, result.stderr)
                    if not expected:
                        self.assertEqual(json.loads(result.stdout)['duration'], 1)
                        self.assertIn(b'aac', subprocess.check_output(['ffprobe', '-v', 'error', '-show_streams',
                                                                      'clip.mp4'], cwd=directory))


if __name__ == '__main__':
    unittest.main()
