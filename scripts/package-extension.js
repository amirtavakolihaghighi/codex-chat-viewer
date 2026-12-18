'use strict';
const Zip = require('adm-zip');
const fs = require('node:fs');
const x = require('../extension/package.json');
const zip = new Zip();
for (const file of ['package.json', 'extension.js', 'matches.js'])
  zip.addLocalFile('extension/' + file, 'extension');
zip.addLocalFile('LICENSE', 'extension');
zip.addLocalFile('THIRD_PARTY_NOTICES.md', 'extension');
zip.addLocalFile('README.md', 'extension');
zip.addFile(
  '[Content_Types].xml',
  Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="json" ContentType="application/json"/><Default Extension="js" ContentType="application/javascript"/><Default Extension="md" ContentType="text/markdown"/>
<Override PartName="/extension/LICENSE" ContentType="text/plain"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>`)
);
zip.addFile(
  'extension.vsixmanifest',
  Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
<Metadata><Identity Language="en-US" Id="${x.name}" Version="${x.version}" Publisher="${x.publisher}"/>
<DisplayName>${x.displayName}</DisplayName><Description xml:space="preserve">${x.description}</Description>
<Categories>Other</Categories><Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="${x.engines.vscode}"/></Properties></Metadata>
<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/>
<Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>`)
);
fs.mkdirSync('dist', { recursive: true });
zip.writeZip('dist/' + x.name + '-' + x.version + '.vsix');
