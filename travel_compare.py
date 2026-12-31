"""Read-only comparison. Never imported by the release writer."""
import csv, hashlib, io, json, os, re, subprocess, sys
from collections import Counter
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit


credit = 'TravelRequirements.info — Entry Requirements Dataset, AXG Sp. z o.o., https://travelrequirements.info/data/ (CC BY 4.0)'
license_url = 'https://creativecommons.org/licenses/by/4.0/'
base = 'https://travelrequirements.info/data/'
statuses = {'visa-free':'visa free','freedom-of-movement':'freedom','eta':'eta','visa-on-arrival':'visa on arrival',
            'evisa':'e-visa','embassy-visa':'visa required','visa-required':'visa required',
            'travel-permit':'special permit','banned':'entry restricted','unconfirmed':None}
sha = lambda b: hashlib.sha256(b).hexdigest()

def require(ok, msg):
    if not ok: raise ValueError(msg)

def checked(path):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size<=4000000,'unsafe input')
    return path.read_bytes()

def fetch(name, cache):
    if cache: return (cache/('tr-'+name)).read_bytes()
    return subprocess.check_output(['curl','--fail','--silent','--show-error','--retry','2',
        '--max-time','60','--max-filesize','20000000',base+name])

def classify(row,old,proposal,source,today):
    status=statuses[row['requirement']]
    days=row.get('maxStayDays')
    require(days is None or (type(days)==int and 0<days<=3660),'invalid duration')
    verified=date.fromisoformat(source['lastVerified'])
    age=(today-verified).days
    require(age>=0,'future verification')
    until=row.get('validUntil')
    blocked=None
    if until and date.fromisoformat(until)<=today: blocked='expiry-review'
    elif not status: blocked='unconfirmed'
    elif source.get('conflict'): blocked='source-conflict'
    elif source.get('unverifiable') or source.get('portalOnly'): blocked='unverifiable'
    elif age>90: blocked='stale'
    elif not source['url'].startswith('https://'): blocked='insecure-source'
    def compare(rule):
        if blocked:return blocked
        if status!=rule['status']:return 'category'
        if days is None or rule.get('days') is None:return 'category-only'
        return 'match' if days==rule['days'] else 'duration'
    a=compare(old)
    if not proposal:return a,None
    b=compare(proposal)
    if blocked:return a,blocked
    if old['status']==proposal['status'] and (a=='category-only' or b=='category-only'):return a,'insufficient-days'
    matches=lambda x:x in ('match','category-only')
    return a,('current' if matches(a) and not matches(b) else 'proposal' if matches(b) and not matches(a) else 'neither-or-ambiguous')

def main(root,out,cache=None):
    today=date.today()
    require(not (root/'destinations').is_symlink(),'linked directory')
    for name,digest in [('LICENSE','9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411'),
                        ('NOTICE.md','2c164a2a552d808f24afd373d568bee3a14c1424df3aefd677ef4bfd67c9fed4')]:
        require(sha(checked(root/name))==digest,'review changed licence or notice')
    rev=subprocess.check_output(['git','-C',str(root),'rev-parse','HEAD'],text=True).strip()
    require(not subprocess.check_output(['git','-C',str(root),'status','--porcelain']),'dirty source')
    index=fetch('index.json',cache)
    m=json.loads(index)
    require(m['id']=='travelrequirements-entry-requirements' and m['license']['spdx']=='CC-BY-4.0' and
            m['license']['url']==license_url and m['publisher']['legalName']=='AXG Sp. z o.o.','licence or publisher changed')
    hashes={'index.json':sha(index)}
    def table(name):
        key=name+'.csv'
        meta=next(d for d in m['distributions'] if d['id']==name)
        b=fetch(key,cache)
        require(len(b)==meta['bytes'] and meta['url']==base+key,'distribution mismatch')
        hashes[key]=sha(b)
        rows=list(csv.DictReader(io.StringIO(b.decode('utf-8-sig'))))
        require(len(rows)==meta['rows'],'partial distribution')
        return rows
    sources={(s['destination_slug'],s['fact_path'],s['source_url'],s['last_verified']):s for s in table('sources')}
    matrix=table('visa-matrix')
    read=lambda p: json.loads(Path(p).read_bytes())
    version=read('version.json')
    require(sha(Path('visa_requirements.json').read_bytes())==version['databaseSha256'],'database mismatch')
    db=read('visa_requirements.json')['passports']
    ids={d['iso2']:d['numeric'] for d in read('destinations.json')['destinations'] if d['sourceKind']=='passport-index-core'}
    people=json.loads(checked(root/'passports.json'))['passports']
    require(len(ids)==len(people)==199 and set(ids)=={p['code'] for p in people} and len(matrix)==len(ids)**2,'coverage drift')
    q=read('pending_review.json') if Path('pending_review.json').exists() else {}
    changes=q.get('changes',[])
    pending={(c['passport'],c['destination']):c for c in changes}
    require(len(pending)==len(changes) and (not changes or q['baseline']==version['databaseSha256']),'stale or duplicate queue')
    docs={}; seen=set(); result=[]; counts=Counter(); queue=Counter(); levels=Counter(); flags=Counter(); dates=[]
    for r in matrix:
        p,d,k=r['passport_code'],r['destination_iso2'],r['destination_slug']
        require(p in ids and d in ids and (p,d) not in seen and re.fullmatch('[a-z0-9-]+',k),'bad pair')
        seen.add((p,d))
        if k not in docs:docs[k]=json.loads(checked(root/'destinations'/(k+'.json')))
        doc=docs[k]
        require(doc['iso2']==d and doc['id']==k,'wrong destination')
        policy=doc['visaPolicy']; x=policy['byPassport'][p]
        s=x.get('source') or policy['defaultSource']
        level='row' if x.get('source') else 'policy'
        path='visaPolicy.'+('byPassport.'+p if level=='row' else 'defaultSource')
        rec=sources[k,path,s['url'],s['lastVerified']]
        require((level,s['url'],s['lastVerified'])==(r['source_level'],r['source_url'],r['source_last_verified']),'source mismatch')
        same=x['requirement']==r['requirement'] and str(x.get('maxStayDays') or '')==r['max_stay_days']
        if not same:
            require(x.get('validUntil') and date.fromisoformat(x['validUntil'])<=today and r['requirement']=='unconfirmed' and not r['max_stay_days'],'JSON/CSV disagreement')
            flags['expiredCsvOverrides']+=1
        if p==d:continue
        old=db[ids[p]][ids[d]]; c=pending.get((p,d))
        require(not c or c['before']==old,'queue rule differs from current')
        a,b=classify(x,old,c and c['after'],s,today)
        dates.append(s['lastVerified']); counts[a]+=1; levels[level]+=1
        if b:queue[b]+=1
        if old.get('sourceType')=='official' and a in ('category','duration'):flags['officialDisagreements']+=1
        if s.get('lastVerified') and (today-date.fromisoformat(s['lastVerified'])).days>90:flags['olderThan90']+=1
        link=urlsplit(s['url'])
        require(link.scheme in ('http','https') and link.hostname and not link.username,'invalid source URL')
        item=dict(passport=p,destination=d,current=old['status'],currentDays=old.get('days'),protected=old.get('sourceType')=='official',
                  external=x['requirement'],days=x.get('maxStayDays'),validUntil=x.get('validUntil'),level=level,provenance=rec['provenance'],
                  source=s['url'],verified=s['lastVerified'],changed=s.get('lastChanged'),comparison=a,
                  record=k,hasExcerpt=bool(x.get('quote') or x.get('evidence')))
        if c:item.update(queueId=c['id'],proposal=c['after']['status'],proposalDays=c['after'].get('days'),alignment=b)
        result.append(item)
    require(len(docs)==199,'destination duplication')
    for (p,d),c in pending.items():
        if (p,d) not in seen:queue['outside-core']+=1
    require(sum(queue.values())==len(changes),'incomplete queue')
    for (p,d),c in pending.items():
        if (p,d) not in seen:
            result.append(dict(passport=p,destination=d,current=c['before']['status'],proposal=c['after']['status'],
                               queueId=c['id'],alignment='outside-core'))
    def priority(item):
        if item.get('alignment')!='proposal':return 3
        if item.get('level')=='row' and item.get('provenance')=='first-party':return 1
        return 2
    review=sorted((x for x in result if 'alignment' in x),key=lambda x:(priority(x),x['destination'],x['passport']))
    for item in review:item['reviewPriority']=priority(item)
    flags['firstPartyRowProposals']=sum(priority(x)==1 for x in review)
    summary=dict(credit=credit,license=license_url,adaptation='Mapped categories and compared with Borderly. No automatic publication.',
                 revision=rev,distributionVersion=m['version'],hashes=hashes,asOf=today.isoformat(),version=version['version'],
                 databaseSha256=version['databaseSha256'],queueId=q.get('queueId'),oldest=min(dates),latest=max(dates),levels=levels,
                 comparison=counts,queue=queue,flags=flags,excludedTerritoryRules=sum(map(len,db.values()))-sum(counts.values()))
    out.mkdir(exist_ok=True)
    for name,data in [('summary',summary),('pairs',[x for x in result if 'comparison' in x]),('queue',review),('priority',[x for x in review if priority(x)==1])]:
        payload=summary if name=='summary' else {'metadata':summary,'rows':data}
        (out/(name+'.json')).write_text(json.dumps(payload,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(summary,ensure_ascii=False))
    if os.getenv('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'],'a') as f:
            print('### TravelRequirements — сравнение без импорта правил\n',credit,'\n\nПоследняя сверка издателя',max(dates),'\n\nОчередь',dict(queue),file=f)

if __name__=='__main__':main(*map(Path,sys.argv[1:]))
