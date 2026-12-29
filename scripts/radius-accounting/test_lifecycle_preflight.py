import copy,unittest
from lifecycle_preflight import validate,NAMES
TENANT="a"*24
ROUTER="b"*24
def row(name,project,wd):
    labels={"com.docker.compose.project":project,"com.docker.compose.project.working_dir":wd,
      "com.docker.compose.project.config_files":wd+"/compose.yml"}
    return {"Name":"/"+name,"Id":name+"-id","Image":"sha256:"+"a"*64,"Config":{"Labels":labels},
      "State":{"Running":True,"Health":{"Status":"healthy"}},"HostConfig":{"Memory":128*1024*1024,"NetworkMode":"container:wg-easy-id","PortBindings":{}},
      "Mounts":[]}
def mount(dest,source,typ="bind",rw=False,name=None):
    return {"Destination":dest,"Source":source,"Type":typ,"RW":rw,**({"Name":name} if name else {})}
def fixtures():
    names=NAMES;rows={}
    for n in names:rows[n]=row(n,"unused","/opt/unused")
    for n in names[1:3]:rows[n]=row(n,"swiftbridge-accounting","/opt/swiftbridge-accounting")
    rows[names[-1]]=row(names[-1],"swiftbridge-managed-relay","/opt/swiftbridge-managed-gateway/relay")
    spool=mount("/var/lib/swiftbridge-accounting","/var/lib/docker/volumes/accounting/_data","volume",True,"accounting")
    receiver=mount("/config/receiver.json","/opt/swiftbridge-accounting/receiver.json")
    rows[names[1]]["Mounts"]=[receiver,spool]
    rows[names[2]]["Mounts"]=[mount("/config/forwarder.json","/opt/swiftbridge-accounting/forwarder.json"),copy.deepcopy(spool)]
    rows[names[3]]["Mounts"]=[copy.deepcopy(receiver),mount("/config/auth-state","/opt/swiftbridge-production-radius/state")]
    return rows
class LifecyclePreflightTests(unittest.TestCase):
    def test_exact_running_services_and_spool_preserved(self):
        result=validate(fixtures(),TENANT,ROUTER)
        self.assertEqual(result["spoolVolume"],"accounting")
        self.assertEqual(result["accountingCompose"]["project"],"swiftbridge-accounting")
        self.assertEqual(result["managedCompose"]["project"],"swiftbridge-managed-relay")
    def test_refuses_wrong_spool_public_port_and_unhealthy_tunnel(self):
        for change in [
            lambda r:r[NAMES[2]]["Mounts"][1].update(Name="wrong"),
            lambda r:r[NAMES[1]]["HostConfig"].update(PortBindings={"1813/udp":[{"HostPort":"1813"}]}),
            lambda r:r[NAMES[0]]["State"]["Health"].update(Status="unhealthy"),
            lambda r:r[NAMES[3]]["Mounts"][0].update(Source="/other"),
            lambda r:r[NAMES[1]]["Config"]["Labels"].update({"com.docker.compose.project":"wrong"}),
        ]:
            rows=fixtures();change(rows)
            with self.assertRaises(ValueError):validate(rows,TENANT,ROUTER)
