"""Run units once and record test identities/outcomes, not raw customer payloads."""
import json,time,unittest
from pathlib import Path
class Result(unittest.TextTestResult):
 def startTest(self,test):super().startTest(test);self.started=getattr(self,'started',{});self.started[test.id()]=time.monotonic()
 def addSuccess(self,test):super().addSuccess(test);rows.append({'id':test.id(),'status':'PASS','processingMs':round((time.monotonic()-self.started[test.id()])*1000,2)})
 def addFailure(self,test,err):super().addFailure(test,err);rows.append({'id':test.id(),'status':'FAIL','errorType':err[0].__name__})
 def addError(self,test,err):super().addError(test,err);rows.append({'id':test.id(),'status':'ERROR','errorType':err[0].__name__})
 def addSkip(self,test,reason):super().addSkip(test,reason);rows.append({'id':test.id(),'status':'SKIPPED'})
rows=[];suite=unittest.defaultTestLoader.discover('ai-agent/tests');result=unittest.TextTestRunner(resultclass=Result,verbosity=0).run(suite)
Path('integration-tests/evidence/ca-release-unit-report.json').write_text(json.dumps({'status':'PASS' if result.wasSuccessful() else 'FAIL','count':result.testsRun,'results':rows},indent=2)+'\n')
raise SystemExit(0 if result.wasSuccessful() else 1)
