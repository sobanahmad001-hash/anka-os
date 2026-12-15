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
p.add_argument('--wordpress-version', choices=['7.1.3','7.1.5'], default='7.1.3')
p.add_argument('--core-zip', help='Optional official WordPress fixture archive matching the selected version')
p.add_argument('--large-figma', action='store_true', help='Rehearse a Figma draft larger than 230 KB on the disposable site')
args=p.parse_args()
if args.large_figma and args.fixture not in ('figma','theme'):
    p.error('The large page fixture requires a Figma page or theme.')
if args.wordpress_version == '7.1.5' and args.fixture not in ('design','figma','theme'):
    p.error('The 7.1.5 opt-in fixture requires design, figma or theme.')
repo=Path(__file__).resolve().parent.parent
out=Path(args.out).resolve();out.mkdir(parents=True,exist_ok=True)
home=out/'isolated-home';home.mkdir(exist_ok=True)
cache=home/'.wordpress-playground'
if not cache.exists():
    source=Path(args.cache_source).resolve()
    assert source.is_dir() and source.name=='.wordpress-playground'
    shutil.copytree(source,cache)
env={key:value for key,value in os.environ.items() if key.upper() in ['PATH','SYSTEMROOT','WINDIR','TEMP','TMP','COMSPEC','PATHEXT']}
cached_url=f'https://wordpress.org/wordpress-{args.wordpress_version}.zip'
core=Path(args.core_zip).resolve(strict=True) if args.core_zip else cache/f'{args.wordpress_version}.zip'
shutil.copyfile(core,cache/('custom-'+hashlib.sha1(cached_url.encode()).hexdigest()[:8]+'.zip'))
env['ANKA_FIXTURE_WORDPRESS_VERSION']=args.wordpress_version
env['ANKA_FIXTURE_WORDPRESS_ZIP_URL']=cached_url
env.update(USERPROFILE=str(home),HOME=str(home),LOCALAPPDATA=str(home/'Local'),APPDATA=str(home/'Roaming'))
Path(env['LOCALAPPDATA']).mkdir(exist_ok=True);Path(env['APPDATA']).mkdir(exist_ok=True)
command=[args.node,'--max-old-space-size=512','--experimental-wasm-jspi',str(repo/('tools/check-website-design-publication-wordpress.mjs' if args.fixture in ('design','figma','theme') else 'tools/check-website-publication-execution-wordpress.mjs' if args.fixture=='execution' else 'tools/check-website-publication-wordpress.mjs')),str(Path(args.runtime).resolve()),str(out)]
if args.fixture in ('figma','theme'):command.append('--figma')
if args.fixture=='theme':command.append('--theme')
if args.large_figma:command.append('--large-figma')
if args.fixture=='figma' and args.fixture_mp4:
    command.append('--figma-video')
    env['ANKA_FIXTURE_MP4_PATH']=str(Path(args.fixture_mp4).resolve(strict=True))
log_path=out/('runtime-'+str(time.time_ns())+'.log')
(out/'latest-log.txt').write_text(str(log_path),encoding='utf-8')
with log_path.open('w',encoding='utf-8') as log:
    result=subprocess.run(command,cwd=repo,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=240,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
print(json.dumps({'exit_code':result.returncode,'log':str(log_path)}))
raise SystemExit(result.returncode)

