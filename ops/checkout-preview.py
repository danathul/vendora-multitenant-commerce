import secrets,sys,os,subprocess,urllib.parse,time
from getpass import getpass
pw=getpass("MySQL password for dana: ")
assert pw
secret=secrets.token_hex(32)
redis=subprocess.Popen(['redis-server','-'],stdin=subprocess.PIPE,stdout=subprocess.DEVNULL)
redis.stdin.write(('bind 127.0.0.1\nport 16347\nsave ""\nappendonly no\nmaxmemory 32mb\nrequirepass '+secret+'\n').encode())
redis.stdin.close()
api=None
try:
 time.sleep(.5)
 assert redis.poll() is None
 url='mysql://dana:'+urllib.parse.quote(pw,safe='')+'@127.0.0.1:3306/shopdb_full?connection_limit=4'
 env=dict(os.environ,DATABASE_URL=url,SESSION_SECRET=secrets.token_hex(32),REDIS_URL='redis://:'+secret+'@127.0.0.1:16347',ELASTIC_URL='http://127.0.0.1:19999',PORT='19347',LAB_SANDBOX='0')
 api=subprocess.Popen(['./node-v24.13.1-linux-x64/bin/node','server.js'],env=env,stdin=subprocess.DEVNULL)
 api.wait()
except KeyboardInterrupt:
 pass
finally:
 if api: api.terminate();api.wait()
 redis.terminate();redis.wait()
