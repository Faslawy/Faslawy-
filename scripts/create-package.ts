import {buildPackageZip} from '../server/packageBuilder.ts';

buildPackageZip()
  .then(({outPath, bytes}) => {
    console.log(`Created ${outPath} (${bytes} bytes)`);
  })
  .catch((err) => {
    console.error('Packaging failed:', err);
    process.exit(1);
  });
