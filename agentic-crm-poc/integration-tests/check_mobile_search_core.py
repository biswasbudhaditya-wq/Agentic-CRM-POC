"""Run pure Core checks using the existing package's libraries; no dependency installation or DB access.

Build crm-backend first (Java 17, mvn -o package), then run this script.
"""
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

root = Path(__file__).resolve().parent.parent
target = root / 'crm-backend' / 'target'
java_home = os.environ.get('JAVA_HOME', '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home')
java = Path(java_home) / 'bin' / 'java'
javac = Path(java_home) / 'bin' / 'javac'
with TemporaryDirectory(prefix='crm-mobile-check-') as temporary:
    temp = Path(temporary)
    libraries = temp / 'lib'
    libraries.mkdir()
    with ZipFile(target / 'crm-backend-0.1.0-SNAPSHOT.jar') as jar:
        for name in jar.namelist():
            if name.startswith('BOOT-INF/lib/') and name.endswith('.jar'):
                with jar.open(name) as source, (libraries / Path(name).name).open('wb') as destination:
                    shutil.copyfileobj(source, destination)
    classpath = os.pathsep.join([str(target / 'classes'), str(libraries / '*')])
    subprocess.run([str(javac), '-cp', classpath, '-d', str(temp),
                    str(root / 'integration-tests' / 'CustomerSearchValidationCheck.java')], check=True)
    subprocess.run([str(java), '-cp', os.pathsep.join([str(temp), classpath]),
                    'com.agenticcrm.core.CustomerSearchValidationCheck'], check=True)
