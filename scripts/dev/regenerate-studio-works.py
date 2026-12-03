"""Audit public studio uploads. Use a fresh --cache DIR for fresh verification.

Run with --pages 0 > inventory.json to follow all listing pages, and review stderr (channel completeness and
per-video verdicts) before replacing the checked-in studio inventory.
"""
import argparse
import concurrent.futures
import hashlib
import html
import json
import re
import sys
import threading
import time
import unicodedata
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

YT = 'https://www.youtube.com'
TM = 'https://www.themoviedb.org'
# FilmRise and Shout are operated by https://www.radialentertainment.com/.
CHANNELS = {
    'FilmRise Movies': ('FilmRiseMovies', 'UC8IHAQMuiJdY6ALuhG7iU8Q', 'movie'),
    'FilmRise Television': ('FilmRiseTelevision', 'UCVVXDVee0JZ2dlPYtpdTZVg', 'tv'),
    'Shout! Studios': ('shoutstudios', 'UCpHaAKu74UHvcYCi2g_PvBQ', 'movie'),
    'Kino Lorber': ('kinolorber', 'UCtlPYzQ188v4gHQ5VyikNiw', 'movie'),
}
PLAYLISTS = {
    'Shout! Studios': 'PLBrrfZs-ew7Pk7PPMeAEOCcCdW_Lqo3HX',
    'Kino Lorber': 'PLiYnNom7SVRNFN32Eb7KISF2HsO8IvVbQ',
}
EXCERPT = re.compile(r'\b(?:trailers?|teasers?|clips?|previews?|highlights|compilation|marathon|reaction|deleted scene|part \d+ of \d+)\b', re.I)
VIDEO = re.compile(r'[\w-]{11}', re.ASCII)
lock = threading.Lock()
last = {}
throttled = set()


def fetch(url, body=None):
    data = json.dumps(body).encode() if body else None
    file = args.cache / hashlib.sha256(url.encode() + (data or b'')).hexdigest()
    if not file.exists():
        host = url.split('/')[2]
        if args.offline:
            raise ValueError('uncached')
        with lock:
            if host in throttled:
                raise ValueError(f'{host} rate limited; retry later with the same cache')
            time.sleep(max(0, last.get(host, 0) + args.delay - time.monotonic()))
            last[host] = time.monotonic()
        headers = {'Content-Type': 'application/json', 'Origin': YT} if data else {}
        request = Request(url, data, headers=headers)
        try:
            with urlopen(request, timeout=22) as response:
                content = response.read(12_000_001)
        except HTTPError as error:
            if error.code == 429:
                with lock:
                    throttled.add(host)
            raise
        if len(content) > 12_000_000:
            raise ValueError('oversized response')
        file.write_bytes(content)
    return file.read_text(encoding='utf-8')


def walk(obj, key):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k == key:
                yield v
            yield from walk(v, key)
    elif isinstance(obj, list):
        for value in obj:
            yield from walk(value, key)


def initial(page, var):
    match = re.search(r'\b' + var + r'\s*=\s*', page)
    if match:
        return json.JSONDecoder().raw_decode(page[match.end():])[0]
    element = {'ytInitialData': 'yt-initial-data', 'ytInitialPlayerResponse': 'yt-initial-player-response'}[var]
    match = re.search(r'<script\b[^>]*\bid="' + element + r'"[^>]*>(.*?)</script>', page, re.S)
    return json.loads(match[1]) if match else {}


def schema(page, kind):
    for payload in re.findall(r'<script[^>]+type="application/ld\+json"[^>]*>(.*?)</script>', page, re.S):
        data = json.loads(payload)
        if data.get('@type') == kind:
            return data
    return {}


def listing(handle, channel, playlist=None):
    page = fetch(f'{YT}/playlist?list={playlist}' if playlist else f'{YT}/@{handle}/videos')
    if not playlist and schema(page, 'ProfilePage').get('url') != f'{YT}/channel/{channel}':
        raise ValueError('channel identity changed')
    data = initial(page, 'ytInitialData')
    if not data:
        raise ValueError('missing channel page data')
    version = re.search(r'"INNERTUBE_CONTEXT_CLIENT_VERSION":"([^"]+)', page)[1]
    found, tokens = {}, set()
    pages = 0
    while True:
        pages += 1
        for card in walk(data, 'lockupViewModel'):
            vid = card.get('contentId', '')
            title = card.get('metadata', {}).get('lockupMetadataViewModel', {}).get('title', {}).get('content')
            if VIDEO.fullmatch(vid) and title and card.get('contentType') == 'LOCKUP_CONTENT_TYPE_VIDEO':
                badge = next((v for v in walk(card.get('contentImage', {}), 'text') if isinstance(v, str) and re.fullmatch(r'(?:\d+:)?\d+:\d{2}', v)), '')
                found[vid] = (title, sum(int(v) * 60**i for i, v in enumerate(reversed(badge.split(':')))) if badge else 0)
        for card in (*walk(data, 'videoRenderer'), *walk(data, 'playlistVideoRenderer')):
            vid, title = card.get('videoId', ''), card.get('title', {})
            text = title.get('simpleText') or ''.join(run.get('text', '') for run in title.get('runs', []))
            if VIDEO.fullmatch(vid) and text:
                found[vid] = (text, 0)
        continuations = [c['token'] for c in walk(data, 'continuationCommand') if c.get('token')]
        if not continuations:
            return found, True
        token = next((value for value in continuations if value not in tokens), None)
        if token is None or (args.pages and pages >= args.pages):
            return found, False
        tokens.add(token)
        try:
            data = json.loads(fetch(f'{YT}/youtubei/v1/browse?prettyPrint=false', {
                'context': {'client': {'clientName': 'WEB', 'clientVersion': version, 'hl': 'en'}},
                'continuation': token,
            }))
        except (OSError, ValueError) as error:
            print(json.dumps(dict(channel=handle, playlist=playlist, error=str(error))), file=sys.stderr)
            return found, False


def norm(value):
    return ' '.join(re.findall(r'[^\W_]+', unicodedata.normalize('NFKC', html.unescape(value)).casefold()))


def duration(value):
    match = re.fullmatch(r'PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?', value or '')
    return sum(int(n or 0) * scale for n, scale in zip(match.groups(), [3600, 60, 1])) if match else 0


def runtime_match(metadata, seconds):
    target = duration(metadata.get('duration'))
    return target > 0 and abs(target - seconds) <= max(30, target * .06)


def phrase_match(a, b):
    words = norm(a).split()
    other = ' ' + norm(b) + ' '
    return any(' ' + ' '.join(words[i:i+7]) + ' ' in other for i in range(len(words)-6))


def search(kind, title):
    page = fetch(f'{TM}/search/{kind}?' + urlencode({'query': title}))
    pattern = rf'href="/{kind}/(\d+)-[^"]*"[^>]*>\s*<h2[^>]*>\s*<span>([^<]+)'
    return list(dict.fromkeys(ident for ident, label in re.findall(pattern, page) if norm(label) == norm(title)))


def movie(title, description, seconds):
    label = re.split(r'\s*[|│]\s*', title)[0]
    y = re.search(r'\s*\(((?:18|19|20)\d{2})\)\s*$', label)
    label = (label[:y.start()] if y else label).strip()
    for ident in search('movie', label):
        data = schema(fetch(f'{TM}/movie/{ident}'), 'Movie')
        year = data.get('datePublished', '')[:4]
        if not year.isdigit() or norm(data['name']) != norm(label) or not runtime_match(data, seconds):
            continue
        evidence = ' ' + norm(title + ' ' + description) + ' '
        actors = {norm(actor['name']) for actor in data.get('actor', []) if actor.get('name')}
        if y and y[1] != year:
            continue
        if (y or f' {year} ' in evidence or sum(f' {actor} ' in evidence for actor in actors) >= 2
                or phrase_match(data.get('description', ''), description)):
            yield dict(type='movie', title=data['name'], year=int(year), tmdbId=int(ident))


def episode(title, _description, seconds):
    parts = [p.strip() for p in re.split(r'[|│]', title)]
    if len(parts) < 2 or not parts[0] or not parts[1]:
        return
    episode_title, show = parts[:2]
    numbers = re.search(r'\bS(\d+)\s*E(\d+)\b', ' '.join(parts[2:]), re.I)
    for ident in search('tv', show):
        page = fetch(f'{TM}/tv/{ident}')
        series = schema(page, 'TVSeries')
        year = (series.get('datePublished') or series.get('startDate') or '')[:4]
        if not year.isdigit() or norm(series['name']) != norm(show):
            continue
        seasons = [int(numbers[1])] if numbers else sorted({
            int(s) for s in re.findall(rf'href="/tv/{ident}(?:-[^/"]+)?/season/([1-9]\d*)"', fetch(f'{TM}/tv/{ident}/seasons'))
        })
        for season in seasons:
            season_page = fetch(f'{TM}/tv/{ident}/season/{season}')
            links = set(re.findall(rf'href="(/tv/{ident}(?:-[^/"]+)?/season/{season}/episode/(\d+))"[^>]*>([^<]+)</a></h3>', season_page))
            for path, number, label in links:
                if norm(label) != norm(episode_title) or (numbers and int(number) != int(numbers[2])):
                    continue
                data = schema(fetch(TM + path), 'TVEpisode')
                if not runtime_match(data, seconds) or not data.get('datePublished') or norm(data['name']) != norm(episode_title):
                    continue
                yield dict(type='episode', title=series['name'], year=int(year), tmdbId=int(ident),
                           season=season, episode=int(number), episodeTitle=data['name'])


def check(name, channel, kind, vid, label, card_seconds):
    try:
        if EXCERPT.search(label):
            return 'excerpt', None
        if card_seconds and card_seconds < (2400 if kind == 'movie' else 900):
            return 'short', None
        page = fetch(f'{YT}/watch?v={vid}')
        video = initial(page, 'ytInitialPlayerResponse')
        detail, play = video.get('videoDetails', {}), video.get('playabilityStatus', {})
        if (detail.get('channelId') != channel or detail.get('videoId') != vid or detail.get('isLiveContent')
                or play.get('status') != 'OK' or play.get('playableInEmbed') is not True):
            return 'not public/embeddable', None
        title = detail['title']
        if EXCERPT.search(title):
            return 'excerpt', None
        desc, seconds = detail.get('shortDescription', ''), int(detail.get('lengthSeconds', 0))
        if seconds < (2400 if kind == 'movie' else 900):
            return 'short', None
        matches = list((movie if kind == 'movie' else episode)(title, desc, seconds))
        if len(matches) != 1:
            return 'no unique release/episode proof', None
        embed = json.loads(fetch(f'{YT}/oembed?' + urlencode({'url': f'{YT}/watch?v={vid}', 'format': 'json'})))
        if embed.get('type') != 'video' or f'{YT}/embed/{vid}' not in embed.get('html', ''):
            return 'oEmbed rejected', None
        return 'verified', dict(videoId=vid, channel=name, uploadTitle=title, **matches[0])
    except (ValueError, KeyError, OSError) as error:
        return f'error: {error}', None


def main():
    global args
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', required=True, type=Path)
    parser.add_argument('--pages', default=20, type=int, help='maximum pages per listing (0 follows every continuation)')
    parser.add_argument('--delay', default=1.5, type=float)
    parser.add_argument('--channel', choices=CHANNELS)
    parser.add_argument('--playlist-only', action='store_true')
    parser.add_argument('--offline', action='store_true', help='emit only entries fully verified from cache')
    args = parser.parse_args()
    if args.pages < 0:
        parser.error('--pages must be nonnegative')
    if not args.offline:
        args.cache.mkdir(parents=True, exist_ok=True)
    root = Path(__file__).resolve().parents[2] / 'src/lib/server/sources'
    existing = {row['videoId'] for part in ('official-works.json', 'filmrise-works.json')
                for row in json.loads((root / part).read_text(encoding='utf-8'))}
    jobs, inventory = {}, {}
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        for name, (handle, channel, kind) in CHANNELS.items():
            if args.channel and args.channel != name:
                continue
            rows, complete = ({}, True) if args.playlist_only or name == 'Kino Lorber' else listing(handle, channel)
            if name in PLAYLISTS:
                extra, playlist_complete = listing(handle, channel, PLAYLISTS[name])
                rows.update(extra)
                complete = complete and playlist_complete
            print(json.dumps(dict(channel=name, enumerated=len(rows), complete=complete)), file=sys.stderr, flush=True)
            for vid, (label, card_seconds) in rows.items():
                jobs[pool.submit(check, name, channel, kind, vid, label, card_seconds)] = (name, vid, label)
        for future in concurrent.futures.as_completed(jobs):
            name, vid, label = jobs[future]
            verdict, entry = future.result()
            print(json.dumps(dict(channel=name, videoId=vid, label=label, verdict=verdict)), file=sys.stderr, flush=True)
            if entry and vid not in existing:
                inventory[vid] = entry
    print(json.dumps(sorted(inventory.values(), key=lambda w: (w['channel'], w['title'], w.get('season', 0), w.get('episode', 0), w['videoId'])), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
