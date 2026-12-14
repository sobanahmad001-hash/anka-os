"""Run only the new isolated publication receiver fixture with cached official runtime assets."""
import argparse, hashlib, json, os, shutil, subprocess, time
from pathlib import Path

p=argparse.ArgumentParser()
p.add_argument('--runtime',required=True)
p.add_argument('--cache-source',required=True)
p.add_argument('--out',required=True)
p.add_argument('--node',default=shutil.which('node'))
p.add_argument('--fixture',choices=['identity','execution','design','figma','theme'],default='identity')
p.add_argument('--fixture-mp4',help='Local synthetic clip for the Figma delivery rehearsal')
args=p.parse_args()
repo=Path(__file__).resolve().parent.parent
out=Path(args.out).resolve();out.mkdir(parents=True,exist_ok=True)
home=out/'isolated-home';home.mkdir(exist_ok=True)
cache=home/'.wordpress-playground'
if not cache.exists():
    source=Path(args.cache_source).resolve()
    assert source.is_dir() and source.name=='.wordpress-playground'
    shutil.copytree(source,cache)
env={key:value for key,value in os.environ.items() if key.upper() in ['PATH','SYSTEMROOT','WINDIR','TEMP','TMP','COMSPEC','PATHEXT']}
cached_url='https://wordpress.org/wordpress-7.1.3.zip'
shutil.copyfile(cache/'7.1.3.zip',cache/('custom-'+hashlib.sha1(cached_url.encode()).hexdigest()[:8]+'.zip'))
env['ANKA_FIXTURE_WORDPRESS_ZIP_URL']=cached_url
env.update(USERPROFILE=str(home),HOME=str(home),LOCALAPPDATA=str(home/'Local'),APPDATA=str(home/'Roaming'))
Path(env['LOCALAPPDATA']).mkdir(exist_ok=True);Path(env['APPDATA']).mkdir(exist_ok=True)
command=[args.node,'--max-old-space-size=512','--experimental-wasm-jspi',str(repo/('tools/check-website-design-publication-wordpress.mjs' if args.fixture in ('design','figma','theme') else 'tools/check-website-publication-execution-wordpress.mjs' if args.fixture=='execution' else 'tools/check-website-publication-wordpress.mjs')),str(Path(args.runtime).resolve()),str(out)]
if args.fixture in ('figma','theme'):command.append('--figma')
if args.fixture=='theme':command.append('--theme')
if args.fixture=='figma' and args.fixture_mp4:
    command.append('--figma-video')
    env['ANKA_FIXTURE_MP4_PATH']=str(Path(args.fixture_mp4).resolve(strict=True))
log_path=out/('runtime-'+str(time.time_ns())+'.log')
(out/'latest-log.txt').write_text(str(log_path),encoding='utf-8')
with log_path.open('w',encoding='utf-8') as log:
    result=subprocess.run(command,cwd=repo,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=240,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
print(json.dumps({'exit_code':result.returncode,'log':str(log_path)}))
raise SystemExit(result.returncode)

