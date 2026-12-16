import json
import sys
import tempfile
import unittest
from pathlib import Path

edge=Path(__file__).resolve().parents[1]/'edge'
sys.path.insert(0,str(edge))
import agent
import adapters


class EdgeTest(unittest.TestCase):
    def setUp(self):
        self.cfg={'device_id':'DEMO-01','gateway_id':'GW-DEMO'}
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path=Path(tmp.name)
        self.con=agent.database(self.path/'test.db',self.cfg)
        self.rows=[json.loads(row) for row in (edge/'DEMO-01.jsonl').read_text().splitlines()]

    def tearDown(self):
        self.con.close()

    def count(self):
        return self.con.execute('SELECT count(*) FROM outbox').fetchone()[0]

    def test_offline_to_replay_and_recovery(self):
        for p in self.rows+self.rows:
            agent.enqueue(self.con,self.cfg,p)
        self.assertEqual(self.count(),25)
        self.con.close()
        self.con=agent.database(self.path/'test.db',self.cfg)
        def down(*args):
            raise TimeoutError()
        agent.flush(self.con,self.cfg,down,True)
        agent.flush(self.con,self.cfg,lambda *_:(302,{}),True)
        agent.flush(self.con,self.cfg,lambda *_:(200,{'ok':True}),True)
        self.assertEqual(self.count(),25)
        agent.export(self.con,self.path/'test')
        self.assertEqual([json.loads(p) for p in (self.path/'test-001.jsonl').read_text().splitlines()],self.rows)
        self.assertEqual(self.count(),25)
        agent.flush(self.con,self.cfg,lambda *_:(201,{'accepted':True,'id':'saved'}),True)
        self.assertEqual(self.count(),0)

    def test_hold_conflict(self):
        a=self.rows[0]
        agent.enqueue(self.con,self.cfg,a)
        with self.assertRaises(ValueError):
            agent.enqueue(self.con,self.cfg,a|{'temperature_c':-20})
        agent.flush(self.con,self.cfg,lambda *_:(409,{'code':'PACKET_CONFLICT'}))
        self.assertEqual(self.con.execute('SELECT issue FROM outbox').fetchone()[0],'PACKET_CONFLICT')
        self.assertEqual(self.count(),1)

    def test_map_offset_and_provenance(self):
        fields = {'temperature_c': {'name': 'temp', 'scale': 0.1, 'offset': -2}}
        obj = {'devEUI': 'DEMO-01', 'object': {'temp': 300, 'event_id': 'e1', 'phase': 'trigger'},
               'rpm_source': 'tachometer', 'fCnt': 4, 'measured_at': agent.now()}
        result = agent.map_packet(self.cfg | {'fields': fields}, obj)
        self.assertEqual(result['temperature_c'], 28)
        self.assertEqual(result['temperature_c'], adapters.fill({}, fields, [300])['temperature_c'])
        self.assertEqual((result['rpm_source'], result['event_id'], result['phase']), ('tachometer','e1','trigger'))
        with self.assertRaises(ValueError):
            agent.map_packet(self.cfg | {'fields': fields}, obj | {'object': {'temp': 'NaN'}})

    def test_decoder(self):
        c=self.cfg|{'fields':{'temperature_c':{'name':'temp','scale':0.1}}}
        obj={'devEUI':'DEMO-01','object':{'temp':320},'fCnt':5,'measured_at':agent.now()}
        data=agent.map_packet(c,obj)
        self.assertEqual(data['temperature_c'],32)
        self.assertEqual(data['message_id'],agent.map_packet(c,obj)['message_id'])
        self.assertEqual(data['sequence'],5)
        with self.assertRaises(ValueError):
            agent.map_packet(c,obj|{'devEUI':'another'})
        self.assertEqual(adapters.fill({},{'velocity_rms_mm_s.x':{'scale':0.01}},[100]),{'velocity_rms_mm_s':{'x':1.0}})


if __name__=='__main__':
    unittest.main()
