"""Run shell preflight/probe logic with fixture paths and fake Docker, never live services."""
import os
import pathlib
import subprocess
import tempfile
import time
import unittest

HERE = pathlib.Path(__file__).resolve().parent
DOCKER = r'''#!/bin/bash
set -eu
echo "$*" >> "$MOCK_LOG"
if [[ "$1" == inspect ]];then
 case "${@: -1}" in
 swiftbridge-production-radius-auth-1) echo "$MOCK_OLD";;
 fixture-auth) echo "$MOCK_AUTH";;
 fixture-agent) echo "$MOCK_AGENT";;
 *) exit 9;;
 esac
elif [[ "$1" == compose ]];then
 if [[ "$*" == *" ps -q auth" ]];then echo fixture-auth
 elif [[ "$*" == *" ps -q agent" ]];then echo fixture-agent
 elif [[ "$*" == *" config -q" ]];then :
 elif [[ "$*" == *" run --rm --no-deps agent "*"--probe-only" ]];then exit "$MOCK_PROBE"
 else exit 9
 fi
else exit 9
fi
'''

class ProbeGuardTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.base=pathlib.Path(self.tmp.name)
        for name in ["runtime.env","staged-images.yml","applied","gateway-staged"]:
            (self.base/name).touch()
        (self.base/"billing-state/policies").mkdir(parents=True)
        bin_dir=self.base/"bin";bin_dir.mkdir()
        for name,source in {"docker":DOCKER,"id":"#!/bin/bash\necho 0\n"}.items():
            script=bin_dir/name;script.write_text(source);script.chmod(0o700)
        self.log=self.base/"calls.log"
        self.env={**os.environ,"PATH":str(bin_dir)+":"+os.environ["PATH"],"MOCK_LOG":str(self.log),
                  "MOCK_OLD":"true","MOCK_AUTH":"true","MOCK_AGENT":"true","MOCK_PROBE":"0"}
    def tearDown(self):
        self.tmp.cleanup()
    def run_script(self,name,*args):
        src=(HERE/name).read_text().replace("base=/opt/swiftbridge-radius-lifecycle",f'base="{self.base}"',1)
        script=self.base/name;script.write_text(src)
        return subprocess.run(["bash",str(script),*args],env=self.env,capture_output=True,text=True,timeout=5)
    def commands(self):
        return self.log.read_text() if self.log.exists() else ""
    def switched(self):
        (self.base/"auth-switched").touch();self.env["MOCK_OLD"]="false"
    def test_staged_before_switch_probe_only(self):
        r=self.run_script("probe-billing-gateway.sh")
        self.assertEqual(r.returncode,0,r.stderr)
        self.assertIn("--probe-only",self.commands())
        self.assertNotIn(" down",self.commands())
        self.assertNotIn(" up ",self.commands())
    def test_post_switch_refresh_while_cache_empty(self):
        self.switched()
        os.utime(self.base/"gateway-staged",(time.time()-1200,time.time()-1200))
        r=self.run_script("probe-billing-gateway.sh")
        self.assertEqual(r.returncode,0,r.stderr)
        self.assertIn("--probe-only",self.commands())
        self.assertLess(time.time()-(self.base/"gateway-staged").stat().st_mtime,10)
    def test_post_switch_imported_policy_and_unhealthy_service_refused(self):
        self.switched()
        (self.base/"billing-state/policies"/"fixture.enc").touch()
        self.assertNotEqual(self.run_script("probe-billing-gateway.sh").returncode,0)
        self.assertNotIn("--probe-only",self.commands())
        (self.base/"billing-state/policies"/"fixture.enc").unlink()
        self.env["MOCK_AGENT"]="false"
        self.assertNotEqual(self.run_script("probe-billing-gateway.sh").returncode,0)
        self.assertNotIn("--probe-only",self.commands())
    def test_stale_switch_requires_new_readiness_before_any_docker_command(self):
        os.utime(self.base/"gateway-staged",(time.time()-1200,time.time()-1200))
        r=self.run_script("switch-controlled-billing-auth.sh","SWITCH-CONTROLLED-AUTH")
        self.assertNotEqual(r.returncode,0)
        self.assertIn("Gateway readiness expired",r.stdout)
        self.assertEqual(self.commands(),"")

if __name__=="__main__":
    unittest.main()
