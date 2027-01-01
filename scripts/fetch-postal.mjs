/**
 * Fetch scans of American mail from Wikimedia Commons: postcards and envelopes that the post office, or whoever sent them, printed a POSTNET, PLANET or Intelligent Mail barcode on, and a few that came up in the same search and have none.
 *
 * Downloaded on demand into `.corpus/commons-postal`, never committed (about 47 MB), because the postcards carry addresses. They are the sizes that Commons makes for anyone to use, up to 3,840 pixels wide, each checked against a pinned hash.
 *
 * Attribution: the contributors of Wikimedia Commons, who are named on the page of each file, and for the postcards the Digital Public Library of America. Public domain, no known restrictions, or CC BY and BY-SA from 3.0 on.
 *
 * Usage: node scripts/fetch-postal.mjs
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

const SOURCE = `https://upload.wikimedia.org/wikipedia/commons`;
const TARGET = join(import.meta.dirname, `..`, `.corpus`, `commons-postal`);
/** A name for each file, from the hash that Commons has for the original, the hash of this size of it, and where it is. */
const FILES = [
  [
    `08b3dc787a0e`,
    `9c8d1cd56a5073aa571738101a0402395cfb9ec610384bb3dfef7c2d59db499a`,
    `thumb/a/a7/Jacobs_Field_-_DPLA_-_50eb0b28fb21b59e11e73a7177167856_%28page_2%29.jpg/3840px-Jacobs_Field_-_DPLA_-_50eb0b28fb21b59e11e73a7177167856_%28page_2%29.jpg`
  ],
  [
    `0e3063ac916f`,
    `f525144f214d98fb764d8b056c87ed76d0529e7659e5e43db66abae0686788b3`,
    `thumb/e/e5/William_Howard_Taft_national_historic_site_-_DPLA_-_24b9e158574bd1f11a62f0c15cd7fb59_%28page_2%29.jpg/3840px-William_Howard_Taft_national_historic_site_-_DPLA_-_24b9e158574bd1f11a62f0c15cd7fb59_%28page_2%29.jpg`
  ],
  [
    `1551b59c0f3f`,
    `7f0ccd8f4b9bfcfca7f2f66cd857a3d7d58929c019df5af1341e957cfb40001d`,
    `thumb/5/5d/US_franking_mark41.jpg/1920px-US_franking_mark41.jpg`
  ],
  [
    `1ff57f27153a`,
    `d2c2f8dc87ce725bf2c4524faa3ec04330656a3eaad9b79c47bcfb01824bdbb6`,
    `thumb/e/e0/Old_Man%27s_Cave_-_DPLA_-_6ec59daf6e2d2ae841c28e6553f1a367_%28page_2%29.jpg/3840px-Old_Man%27s_Cave_-_DPLA_-_6ec59daf6e2d2ae841c28e6553f1a367_%28page_2%29.jpg`
  ],
  [
    `20fc7a853f5f`,
    `578051d31aba83ac2c65d6277ca90f13c4d1295a960edbf83449cf75ae4cef2b`,
    `thumb/0/08/US_franking_mark14.jpg/1920px-US_franking_mark14.jpg`
  ],
  [
    `2869143ee60b`,
    `9e5f02c6883caecce68945365ebf63211e5931b6121a2cf53e83c94ee75de52f`,
    `thumb/4/45/Oxford00035_-_DPLA_-_99d865bc2df435517f8ca3978d983ba4_%28page_2%29.jpg/3840px-Oxford00035_-_DPLA_-_99d865bc2df435517f8ca3978d983ba4_%28page_2%29.jpg`
  ],
  [
    `290c814d0460`,
    `8b3fde4f465884551eb453ff03bcfd6dc2e3098299b078c856deb339aa7e8cbe`,
    `thumb/6/6e/Greetings_from_Ohio_-_DPLA_-_71b53cd71f6d110b125fdd7199289c80_%28page_2%29.jpg/3840px-Greetings_from_Ohio_-_DPLA_-_71b53cd71f6d110b125fdd7199289c80_%28page_2%29.jpg`
  ],
  [
    `2ddf8e5079d8`,
    `45a49db3978d0772a0903e50c01a94bf017c2d88d561b092cb20c64c9371f5b4`,
    `thumb/8/81/US_franking_mark18.jpg/1920px-US_franking_mark18.jpg`
  ],
  [
    `2e6a155654b0`,
    `3d268eb646f15264d25ecd448918f3c22aa31b75cf8d8acd3244a8d92f4d6f35`,
    `thumb/3/31/Ohio_State_University_oval_-_DPLA_-_981b2d184e98120ede133c614c3a216b_%28page_2%29.jpg/3840px-Ohio_State_University_oval_-_DPLA_-_981b2d184e98120ede133c614c3a216b_%28page_2%29.jpg`
  ],
  [
    `3731301774d5`,
    `5c1082e77eaed54fd4bf84a430c4dca472334e5a58273b24dd37a4f53fbcfbed`,
    `thumb/e/e6/Ohio_Union_at_the_Ohio_State_University_-_DPLA_-_336dc33102efef6dc7e60217d5bef836_%28page_2%29.jpg/3840px-Ohio_Union_at_the_Ohio_State_University_-_DPLA_-_336dc33102efef6dc7e60217d5bef836_%28page_2%29.jpg`
  ],
  [
    `38129c9ed9ee`,
    `25639aa758fa70e3a929137fb36f63bbb947add1b04d8a3b717c1aea92a84f83`,
    `thumb/9/93/US_franking_mark11.jpg/1920px-US_franking_mark11.jpg`
  ],
  [
    `39dd43f1735c`,
    `2b21725c0a8d05a4dad3323a205dbb7b84b9c224e1b5db4ef2f3955385b8efdc`,
    `thumb/2/20/US_franking_mark30.jpg/1920px-US_franking_mark30.jpg`
  ],
  [
    `4a359bea8ed7`,
    `c9254b653cf3de42df3d08d44f5a9e5da027790aaf6c57e8efbd39a28530646a`,
    `thumb/4/44/Ohio_State_Buckeyes_-_DPLA_-_3e860ca0da1a6e1bd90b3f38fcb705f0_%28page_2%29.jpg/3840px-Ohio_State_Buckeyes_-_DPLA_-_3e860ca0da1a6e1bd90b3f38fcb705f0_%28page_2%29.jpg`
  ],
  [
    `4e5f6c8e0491`,
    `685852e7cfb0dadbc31acc4dc5fecef48c354e14d871b31ed3cf3d16f0eb729a`,
    `thumb/b/b3/US_franking_mark28.jpg/1920px-US_franking_mark28.jpg`
  ],
  [
    `4ef067f5f67f`,
    `0432f8f7d8f7552d3254e586fc651cae1d76d990ac2334cde7f5bab67ac78648`,
    `thumb/1/13/Ohio_Mother_of_Presidents_-_DPLA_-_9bb0cbae1e94d14bb289c975ebfb9ed6_%28page_2%29.jpg/3840px-Ohio_Mother_of_Presidents_-_DPLA_-_9bb0cbae1e94d14bb289c975ebfb9ed6_%28page_2%29.jpg`
  ],
  [
    `52e7b6088ae0`,
    `b8ee94c19b2d0b938c149ca277dd9107b37cfb960c248578aff99aced5b6f21c`,
    `thumb/f/f7/UAE_Type_PO2.jpg/1280px-UAE_Type_PO2.jpg`
  ],
  [
    `5366de8d8a22`,
    `cc2312c65ea0b9510f74f0329f5d83f2a4b5af746515847006ad8939800bc1fa`,
    `thumb/a/a9/Statehouse_and_Great_Seal_of_Ohio_-_DPLA_-_9bae388c5071460bd2a4a71744789016_%28page_1%29.jpg/3840px-Statehouse_and_Great_Seal_of_Ohio_-_DPLA_-_9bae388c5071460bd2a4a71744789016_%28page_1%29.jpg`
  ],
  [
    `57c4dfccc71d`,
    `435990e31cbf60c88cdfd1e01601842cd2ad7312e3ed9efc2a90899e4b69d238`,
    `thumb/9/9f/US_franking_mark22.jpg/1920px-US_franking_mark22.jpg`
  ],
  [
    `58e6c3391d07`,
    `e6b2030389ef51fa4803047a64b0638cbc6e5238724ca631997beabc756792f6`,
    `thumb/0/05/Dining_room_Harding_home_-_DPLA_-_c48e9431585c5614874049af858297ba_%28page_2%29.jpg/3840px-Dining_room_Harding_home_-_DPLA_-_c48e9431585c5614874049af858297ba_%28page_2%29.jpg`
  ],
  [
    `693a00cea347`,
    `1bb2e21d6e6e83873599307f1c8d80346c75094a109e40d1b2f882905668fbd1`,
    `thumb/d/d2/Malabar_Farm_State_Park_-_DPLA_-_9ee6f556f1bc9e5ff8cdcca3a828a108_%28page_2%29.jpg/3840px-Malabar_Farm_State_Park_-_DPLA_-_9ee6f556f1bc9e5ff8cdcca3a828a108_%28page_2%29.jpg`
  ],
  [
    `6da6795ea48f`,
    `e51550bd92a3cefade594b5f824c3c12b960bf71380d501014017c9f5b335227`,
    `thumb/5/57/Harding_Memorial_-_DPLA_-_12991466bc4a7f8dc31e7939871c4ea9_%28page_2%29.jpg/3840px-Harding_Memorial_-_DPLA_-_12991466bc4a7f8dc31e7939871c4ea9_%28page_2%29.jpg`
  ],
  [
    `77646d6f2487`,
    `7fdc26ea322000831dec8522d3d1f2cc9c52e3b869fc89baa7549cb5a160eb80`,
    `thumb/9/92/Ohio_State_-_DPLA_-_53ec7029d162c12849701c5884ef0fa1_%28page_2%29.jpg/3840px-Ohio_State_-_DPLA_-_53ec7029d162c12849701c5884ef0fa1_%28page_2%29.jpg`
  ],
  [
    `7e72f8c47652`,
    `5739eba3a34a62c23e9af9145818187572be18c113fd5da77a86ab75a859bb62`,
    `thumb/2/28/US_franking_mark03.JPG/1280px-US_franking_mark03.JPG`
  ],
  [
    `8cc91f41407d`,
    `23f460e0e3285d21ba5f5ad30fc1f4475759de15c9b2442ea68dda68bc8b53b4`,
    `thumb/b/b2/Garfield_monument_statue_-_DPLA_-_c197c864382f61829af62169d6f74079_%28page_2%29.jpg/3840px-Garfield_monument_statue_-_DPLA_-_c197c864382f61829af62169d6f74079_%28page_2%29.jpg`
  ],
  [
    `8e2b600a8b7d`,
    `e6ce1129f63dee6b88dc44007f565a307b8e27a3df80da057e634b3f0ef48343`,
    `thumb/0/01/Ohio_Mother_of_Presidents_-_DPLA_-_3c0d1d5615942893d7df6e6687a2854c_%28page_2%29.jpg/3840px-Ohio_Mother_of_Presidents_-_DPLA_-_3c0d1d5615942893d7df6e6687a2854c_%28page_2%29.jpg`
  ],
  [
    `9413ff5a2040`,
    `86373dfaefbfa03a6f35c00220c87d2aed800f6685b8457cc4f315169dc23557`,
    `thumb/c/c1/US_franking_mark38.jpg/1280px-US_franking_mark38.jpg`
  ],
  [
    `9751571806a4`,
    `47ae9abd57e29873e384b24b1671b24808f431e524a8cb7e1538946c6dae022d`,
    `thumb/c/c8/Harding_home_-_DPLA_-_7d0e5719163705cb248eb8e5f3217072_%28page_2%29.jpg/3840px-Harding_home_-_DPLA_-_7d0e5719163705cb248eb8e5f3217072_%28page_2%29.jpg`
  ],
  [
    `97df018b76de`,
    `a1edaea0f19e4e469c7c312baffffeb7c5daf91cde995140ebf8afb3707f51a1`,
    `thumb/2/2a/Inaugural_ball_McKinley_Presidential_Library_%26_Museum_-_DPLA_-_7371267b0d9dee126a5856cc1fbcb0a3_%28page_2%29.jpg/3840px-Inaugural_ball_McKinley_Presidential_Library_%26_Museum_-_DPLA_-_7371267b0d9dee126a5856cc1fbcb0a3_%28page_2%29.jpg`
  ],
  [
    `9956013c27bd`,
    `5bb87e4c4c4ee1fc8ac9c1665816a3fe1572b4eafde80281b3c6f5950a401765`,
    `thumb/e/e2/National_First_Ladies_Library_-_DPLA_-_d991fe43ffc0468ad098f87b9179695b_%28page_2%29.jpg/3840px-National_First_Ladies_Library_-_DPLA_-_d991fe43ffc0468ad098f87b9179695b_%28page_2%29.jpg`
  ],
  [
    `9e7d216f0006`,
    `178242827a19eccbaf7ac462b6aeacbf9b6420fc03ce9901c9e987dfbcc77af6`,
    `thumb/6/6b/Amish_country_-_DPLA_-_a041b46cfff727e57494b26462e2cb76_%28page_2%29.jpg/3840px-Amish_country_-_DPLA_-_a041b46cfff727e57494b26462e2cb76_%28page_2%29.jpg`
  ],
  [
    `a27d3bb68d38`,
    `9bd5de7836daa6bbbc6fa19f8ee312ee07eab8d55b30ecc44e0ffd272e086743`,
    `thumb/d/d0/US_franking_mark01.jpg/1920px-US_franking_mark01.jpg`
  ],
  [
    `a3f428b04598`,
    `2ef0e93eb8981a46d93306712e5a9883f31af3320f4a442f995f65ea5a2982be`,
    `thumb/1/17/US_franking_mark09.jpg/1920px-US_franking_mark09.jpg`
  ],
  [
    `addb9d579f12`,
    `d99676b32cdaa86442f64e86e39da7498ca5ac07e87c1971cd023a0c1d72350c`,
    `thumb/5/50/PutInBay00073_-_DPLA_-_7f67934b63d5f87f7c03c5d755cea3fa_%28page_2%29.jpg/3840px-PutInBay00073_-_DPLA_-_7f67934b63d5f87f7c03c5d755cea3fa_%28page_2%29.jpg`
  ],
  [
    `b18bb39b7eb6`,
    `18dc55f1c252188f993553cf26e75df22e33011f69e9018c7c2ea81f350751b6`,
    `thumb/2/20/Amish_Country_-_DPLA_-_51ba194191839e8fd5e1f0b385aaca66_%28page_2%29.jpg/3840px-Amish_Country_-_DPLA_-_51ba194191839e8fd5e1f0b385aaca66_%28page_2%29.jpg`
  ],
  [
    `b5c341ff3d95`,
    `13380d4c27378905e310fdd1c2af7ace7634637e0b09fe207af0a2749079c8a5`,
    `thumb/3/3b/US_franking_mark36.jpg/1920px-US_franking_mark36.jpg`
  ],
  [
    `bb3ac51d83cd`,
    `e29b94d4b7034f9a442579add19a86507e6b1341638559f240c430b1ea02a49e`,
    `thumb/9/97/US_franking_mark33.jpg/1920px-US_franking_mark33.jpg`
  ],
  [
    `c21201637913`,
    `fe13f3101866dee188f65758e91c63c7f22bf2ce1c4c93f34fe719bf192379a4`,
    `thumb/5/5a/US_franking_mark24.jpg/1920px-US_franking_mark24.jpg`
  ],
  [
    `c26eafbe07a3`,
    `7220f7fc4f306173f44e46c7702861977c470daa0ff993f3fa52b5b04d86765d`,
    `thumb/f/f4/US_franking_mark16.jpg/1920px-US_franking_mark16.jpg`
  ],
  [
    `cb05fbef751a`,
    `e9a7409fd977b20a5afb63ef343d71f6acfd6920b3681d91951a55ff535a47bb`,
    `thumb/8/85/Buckeye_Nation_OSU_-_DPLA_-_d37f6f2df6039ee84ca612474001ee00_%28page_2%29.jpg/3840px-Buckeye_Nation_OSU_-_DPLA_-_d37f6f2df6039ee84ca612474001ee00_%28page_2%29.jpg`
  ],
  [
    `d3b3e9caa7e6`,
    `74cc8cd3e4cd0d4a330d6a01523039fb69604222abbe9b4e06663303fe588d18`,
    `thumb/e/eb/Statehouse_and_Great_Seal_of_Ohio_-_DPLA_-_9bae388c5071460bd2a4a71744789016_%28page_2%29.jpg/3840px-Statehouse_and_Great_Seal_of_Ohio_-_DPLA_-_9bae388c5071460bd2a4a71744789016_%28page_2%29.jpg`
  ],
  [
    `dc36e54f729e`,
    `449b11f39cfc330d9c614a568c692049ffa8e1ed9153794c203cc801786bc6b7`,
    `thumb/b/b4/James_A._Garfield_national_historic_site_-_DPLA_-_6123393274625b5381447a1e173f61c0_%28page_2%29.jpg/3840px-James_A._Garfield_national_historic_site_-_DPLA_-_6123393274625b5381447a1e173f61c0_%28page_2%29.jpg`
  ],
  [
    `df955b370d13`,
    `caecba4e8e97eaa1c004d6f40a8f09803edecc713fffa7fe482a75c49c079511`,
    `thumb/5/58/US_franking_mark07.jpg/1920px-US_franking_mark07.jpg`
  ],
  [
    `e07cee6374b6`,
    `31c41e22438f218d14c000f117f92caf61426891e0a58fc6b8d616aa37db2bfe`,
    `thumb/b/b7/US_franking_mark05.jpg/1280px-US_franking_mark05.jpg`
  ],
  [
    `e3df760bacb6`,
    `e28d8c835350377bb119608f12a7b71e3d9bafa7224161a6e1cb91286aab321a`,
    `thumb/e/e5/Ohio_State_University_Buckeyes_-_DPLA_-_5f330086b28b6714bb21533b878aad93_%28page_2%29.jpg/3840px-Ohio_State_University_Buckeyes_-_DPLA_-_5f330086b28b6714bb21533b878aad93_%28page_2%29.jpg`
  ],
  [
    `fb347483d78c`,
    `43b742aa9c2180e48ccf2808fe5c39eeefbdccbeb5baf80ec037b2ba8c50a463`,
    `thumb/a/a3/What_is_a_Buckeye%3F_-_DPLA_-_a52db62c6a2d12183d1ba0edfd16769f_%28page_2%29.jpg/3840px-What_is_a_Buckeye%3F_-_DPLA_-_a52db62c6a2d12183d1ba0edfd16769f_%28page_2%29.jpg`
  ]
];

const sha256 = (body) => createHash(`sha256`).update(body).digest(`hex`);

const download = async (path) => {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`${SOURCE}/${path}`, {
      headers: { "user-agent": `barcode-corpus-fetch` }
    });
    if (response.ok) return Buffer.from(await response.arrayBuffer());
    if (response.status !== 429 || attempt === 3) {
      throw new Error(`${response.status} ${response.statusText} for ${path}`);
    }
    // It says how long to stay away when it has had enough.
    const seconds = Number(response.headers.get(`retry-after`) ?? 60);
    console.log(`Asked to wait for ${seconds} s`);
    await setTimeout(1000 * (seconds + 1));
  }
};

await mkdir(TARGET, { recursive: true });
for (const [name, hash, path] of FILES) {
  const target = join(TARGET, `${name}.jpg`);
  const present = await readFile(target).catch(() => null);
  if (present !== null && sha256(present) === hash) continue;
  const body = await download(path);
  if (sha256(body) !== hash) throw new Error(`${path} is not what it was`);
  await writeFile(target, body);
  await setTimeout(5000);
}
console.log(`${FILES.length} images in .corpus/commons-postal`);
