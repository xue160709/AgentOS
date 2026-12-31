"""Read-only offline validation for the formal UI records. Requires Python 3.9+."""
import hashlib
import json
from pathlib import Path
import re
import struct
import sys

if not __debug__:
    raise SystemExit('Run without -O')
ROOT=Path(__file__).resolve().parent
COMMIT='51f03ae783e49890a253d721f9e0f692ee147af8'
TREE='ab16758aed78c8aa4c3be7e17c4b26410fc0df37'
BLOB='df047441796f230f35807639e0808f3dbc57b9e7'
RUNS={'main':('primary',32),'connect':('empty-mcp',8),'assistant':('empty-agent',8),'layout':('compact',26)}
SCRIPTS={'runner':'launch.cjs','suite':'suite.cjs','layout':'compact.cjs','addProject':'add-project.cjs'}
CASES={'AC-01':2,'AC-02':1,'AC-03':2,'AC-04':2,'AC-05':3,'AC-06':2,'AC-07':1}
def file(path):
    f=ROOT/path
    assert not Path(path).is_absolute() and '..' not in Path(path).parts, path
    assert f.is_file() and not f.is_symlink() and f.resolve().is_relative_to(ROOT),path
    return f
def sha(path):
    return hashlib.sha256(file(path).read_bytes()).hexdigest()
def load(path):
    return json.loads(file(path).read_text(encoding='utf-8'))
def events(path):
    return [json.loads(line) for line in file(path).read_text(encoding='utf-8').splitlines()]

def build_index():
    # Never include ephemeral Chromium state or app data in the archival evidence.
    files={'verdict.md','check-evidence.py','build.sha256',*SCRIPTS.values()}
    output={'verify_commit':COMMIT,'tree':TREE,'revision':1,'contract_blob':BLOB,'status':'PASS','verdict':CASES,'runs':[]}
    manifest=file('build.sha256').read_text(encoding='utf-8').splitlines()
    assert len(manifest)>=4 and all(re.fullmatch(r'[a-f0-9]{64}  (?:dist|dist-electron)/.+',line) for line in manifest)
    expected=[l.split('  ',1)[1]+': OK' for l in manifest]
    captures=0
    layout_count=0
    profiles=set()
    for run,(test,expected_count) in RUNS.items():
        base=ROOT/run
        v=load(run+'/version.json')
        end=load(run+'/result.json')
        audit=load(run+'/isolation.json')
        assert v['commit']==end['afterCommit']==COMMIT and v['tree']==end['afterTree']==TREE and v['acBlob']==BLOB
        assert v['revision']==1 and v['test']==test and v['name']==run and v['clean'] and end['afterStatus']==''
        assert v['build'].endswith('/release2') and audit['startURL']=='file://'+v['build']+'/dist/index.html'
        assert v['home'] not in profiles and v['profile'] not in profiles
        profiles.update([v['home'],v['profile']])
        assert v['manifestSha256']==sha('build.sha256') and v['files']==len(manifest)
        assert file(run+'/manifest-check.log').read_text(encoding='utf-8').splitlines()==expected
        for key,path in SCRIPTS.items():
            assert v[key]==sha(path),path
        assert end['status']==0 and not end['signal'] and end['command']=='node launch.cjs '+run+' '+test
        assert audit['hidden'] and not audit['errors'] and not audit['clearInvokes'] and not audit['accountWrites']
        assert audit['preferenceInjected']==(1 if run=='main' else 0)
        assert audit['searchTest']==([{'provider':'duckduckgo','mode':'agentos'}] if run=='main' else [])
        screenshots=list(base.glob('*.png'))
        assert len(screenshots)==expected_count,(run,len(screenshots),expected_count)
        captures+=len(screenshots)
        for p in screenshots:
            raw=file(p.relative_to(ROOT)).read_bytes()
            assert raw.startswith(b'\x89PNG\r\n\x1a\n') and raw.endswith(b'IEND\xaeB\x60\x82')
            assert struct.unpack('>2I',raw[16:24]) in [(1280,820),(640,680)]
        docs=sorted(base.glob('AC-*.jsonl'))
        assert len(docs)=={'main':13,'connect':1,'assistant':1,'layout':3}[run],(run,len(docs))
        steps={}
        for d in docs:
            lines=events(d.relative_to(ROOT))
            assert lines[-1]['event']=='all automated checks passed',d
            assert lines[-1]['data']==d.stem and lines[0]['event']=='start'
            for line in lines:
                key=line['event']; data=line['data']
                steps[key]=data
                assert key!='check needs review',line
                if key.startswith('layout '):
                    assert data['over']==[] and data['body'][0]==data['body'][1] and data['measured']>0,key
                    layout_count+=1
                if key.startswith('click '):
                    assert data['hit'] and data['enabled'],line
        setup=events(run+'/00-setup.jsonl')
        assert any(x['event']=='click #btn-footer-settings' and x['data']['hit'] for x in setup)
        if test.startswith('empty-'):
            category=test.split('-',1)[1]
            route='#settings/'+category
            assert any(x['event']=='click [data-testid="initial-bots"]' for x in setup)
            picks=audit['picker']
            assert len(picks)==2 and all(p['directory'] for p in picks)
            assert picks[0]['request']=='cancel' and picks[0]['canceled'] and not picks[1]['canceled'] and picks[1]['request']=='choose'
            picked=picks[1]['selected']
            assert picked.startswith(v['home']+'/') and '/CodeX-UI-Template/' in picked and Path(picked).is_absolute()
            assert steps['empty-on-disk']['projects']==steps['cancelled-picker']['projects']==[]
            assert steps['05-picker-cancel']['url']==route and '新增项目' in steps['05-picker-cancel']['body']
            assert steps['picked-absolute-directory']==picks[1]
            assert steps['05-back-in-app']['url']=='' and Path(picked).name in steps['05-back-in-app']['body']
            selected_id=None
            for name in ['05-added','05-reopened','05-after-reload']:
                capture=steps[name]
                disk=steps[name+'-disk']
                assert capture['url']==route and Path(picked).name in capture['body']
                assert ('哪些项目能使用' if category=='mcp' else '仅用于') in capture['body']
                assert disk['markerUnchanged'] and len(disk['projects'])==1
                row=disk['projects'][0]
                assert row['path']==picked and row['name']==Path(picked).name and row['id']==disk['active']
                assert row['id'] and row['id']!='project-codex-ui-template'
                if selected_id is not None: assert selected_id==row['id']
                selected_id=row['id']
        else:
            assert audit['picker']==[]
        if run=='main':
            assert steps['after route reopen']=={'disk':True,'checked':True}
            assert steps['retry state']=={'before':True,'after':False,'ui':False}
            assert steps['after both cancellations']['clearInvokes']==0
            assert steps['01-located']['focus']['focusVisible'] and steps['01-located']['focus']['name']=='护眼模式'
            assert '缺密钥' in steps['04-missing']['body'] and '已填写密钥' in steps['04-custom-reopened']['body']
            assert '山海杂志' in steps['05-mcp']['body'] and '山海杂志' in steps['05-agent']['body']
            assert '此版本不支持在应用内检查或安装更新' in steps['06-updates']['body']
        if run=='layout':
            for lang in ['zh','en']:
                for kind in ['wide','compact']:
                    point=steps['07-'+lang+'-'+kind+'-focus']
                    assert point['focus']['focusVisible']
                    m=steps['layout '+lang+'-'+kind+'-focus']
                    assert m['window']==([640,680] if kind=='compact' else [1280,820])
                    assert m['dark']==((lang=='zh')==(kind=='compact'))
                    if kind=='compact': assert m['navState']=='none'
        output['runs'].append({'name':run,'command':end['command'],'exit':end['status'],'screenshots':len(screenshots)})
        files.update(str(f.relative_to(ROOT)) for f in base.glob('*') if f.is_file() and f.suffix in ('.json','.log','.jsonl','.png'))
    assert layout_count==22 and captures==74 and len(profiles)==8
    output.update(layoutChecks=layout_count,screenshots=captures)
    report=file('verdict.md').read_text(encoding='utf-8')
    assert COMMIT in report and BLOB in report and TREE in report and all(x in report for x in CASES)
    for path in re.findall(r'\]\(([^)]+)\)',report):
        assert path in files or path=='evidence.json',path
    output['sha256']={p:sha(p) for p in sorted(files)}
    return output

if __name__=='__main__':
    assert len(sys.argv)==1
    expected=load('evidence.json')
    for path,digest in expected['sha256'].items():
        assert sha(path)==digest,'Digest mismatch: '+path
    actual=build_index()
    assert actual==expected,'Evidence index mismatch'
    print('PASS | 7 ACs | 13 Given cases | 2 absolute-directory flows | 74 screenshots | 22 layout checks |',len(actual['sha256']),'verified digests')
