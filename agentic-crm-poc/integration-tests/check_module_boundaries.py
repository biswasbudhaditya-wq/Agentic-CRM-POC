"""Exercise transaction guards against the built package without a database or new test dependencies."""
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

root = Path(__file__).resolve().parent.parent
target = root / 'crm-backend' / 'target'
java_home = Path(os.environ.get('JAVA_HOME', '/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home'))
with TemporaryDirectory(prefix='crm-boundary-check-') as temporary:
    temp = Path(temporary)
    libraries = temp / 'lib'
    libraries.mkdir()
    with ZipFile(target / 'crm-backend-0.1.0-SNAPSHOT.jar') as jar:
        for name in jar.namelist():
            if name.startswith('BOOT-INF/lib/') and name.endswith('.jar'):
                with jar.open(name) as source, (libraries / Path(name).name).open('wb') as destination:
                    shutil.copyfileobj(source, destination)
    classpath = os.pathsep.join([str(target / 'classes'), str(libraries / '*')])
    subprocess.run([str(java_home / 'bin/javac'), '-cp', classpath, '-d', str(temp),
                    str(root / 'integration-tests/ModuleBoundaryCheck.java')], check=True)
    subprocess.run([str(java_home / 'bin/java'), '-cp', os.pathsep.join([str(temp), classpath]),
                    'com.agenticcrm.core.ModuleBoundaryCheck'], check=True)
