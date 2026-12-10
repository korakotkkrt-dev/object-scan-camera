# SlopeScan 3D

สแกนวัตถุ ต้นไม้ และพื้นที่จากภาพถ่ายจริง เปิดที่ [GitHub Pages ของโครงการ](https://korakotkkrt-dev.github.io/object-scan-camera/scan02/) ใช้กล้องหรือเลือก JPG/PNG ได้สูงสุด 200 ภาพต่อชุด แล้วเลือกประมวลผลบนคอมพิวเตอร์หรือทดลองสร้างโมเดลในเบราว์เซอร์สำหรับชุด 8–32 ภาพที่มีสัดส่วนเดียวกัน

## การประมวลผลบนคอมพิวเตอร์

1. เปิด **ประมวลผลบนคอม / เปิดโมเดล** แล้วดาวน์โหลด ZIP หรือใช้โฟลเดอร์ภาพต้นฉบับบนคอมพิวเตอร์โดยตรง หากภาพมีอยู่บนคอมพิวเตอร์แล้วใช้โฟลเดอร์ได้เลย
2. เปิด PowerShell ในโฟลเดอร์โค้ด ติดตั้ง Python 3.12 และสร้าง environment สำหรับงานนี้

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r scan02\desktop\requirements.txt
$sourcePhotos = 'D:\LocalSurvey\photos'
$scanJob = 'D:\LocalSurvey\scan-job-01'
.\.venv\Scripts\python.exe scan02\desktop\reconstruct.py $sourcePhotos $scanJob --count 200 --size 960 --threads 3
```

   ต้องใช้โฟลเดอร์ผลลัพธ์ใหม่ที่อยู่นอก Git checkout คำสั่งนี้ใช้ COLMAP CPU และตรวจผลการเชื่อมภาพก่อนเขียน **point-cloud.ply** กรณีต้องการใช้เฉพาะ incremental SfM หรือ GLOMAP กำหนด `--mapper incremental` หรือ `--mapper global` ได้
3. หากต้องการ Gaussian Splatting ให้ดาวน์โหลด [Brush v0.3.0](https://github.com/ArthurBrussee/brush/releases/tag/v0.3.0) รุ่น Windows แล้วระบุที่อยู่โปรแกรม

```powershell
$brush = 'D:\Apps\Brush\brush_app.exe'
.\.venv\Scripts\python.exe scan02\desktop\train_splats.py $scanJob --brush $brush --steps 2200 --resolution 640 --max-splats 65000
```

   เริ่มที่ `--steps 320 --resolution 512 --max-splats 20000` เพื่อทดสอบ GPU ก่อน เพิ่ม `--eval-split 10` เมื่อต้องการกันภาพที่ลงทะเบียนส่วนหนึ่งไว้ประเมิน PSNR/SSIM
4. ในเว็บเดิมกด **เปิดไฟล์โมเดล** แล้วเลือก `point-cloud.ply` หรือ `gaussian\gaussian-splats.ply` ลากหรือบีบนิ้วเพื่อหมุนและซูม ดาวน์โหลดไฟล์เดิมกลับจากหน้าดูโมเดลได้

## เปิดผลสแกนที่บันทึกไว้

เข้า [ผลสแกน](https://korakotkkrt-dev.github.io/object-scan-camera/scan02/results/) แล้วเลือก **เพิ่มไฟล์โมเดล** เพื่อเก็บ PLY, SPLAT, KSPLAT หรือ SPZ บนเบราว์เซอร์ หรือกด **เก็บในผลสแกน** จากหน้าดูโมเดลใน SlopeScan 3D จากนั้นเปิดดูได้อีกโดยไม่ต้องประมวลผลใหม่

มือถือและคอมพิวเตอร์เก็บรายการแยกกัน หากเปลี่ยนเครื่อง ให้นำไฟล์เดิมเข้าเพียงครั้งเดียวบนเครื่องนั้น เก็บ PLY ต้นฉบับไว้ เพราะการล้างข้อมูลเว็บไซต์หรือใช้โหมดส่วนตัวอาจลบรายการที่บันทึก

สำหรับชุดผลที่เข้ารหัส ให้เปิดลิงก์ที่ได้รับแล้วกด **เลือกไฟล์ชุดผล** เพื่อเปิดและบันทึกโมเดลทั้งหมดในครั้งเดียว ผู้ดูแลสามารถสร้างชุดผลด้วย `node scan02/desktop/share_results.mjs OUTPUT_DIR MODEL_PATH DISPLAY_NAME.ply` โดยให้ OUTPUT_DIR อยู่นอก checkout ส่งไฟล์ `.bin` และลิงก์จาก `private-link.txt` ทางช่องทางส่วนตัวของผู้รับ

### ข้อมูลและขอบเขตการใช้งาน

- ภาพและไฟล์โมเดลถูกอ่านในเครื่อง ไฟล์ ZIP จากภาพนำเข้าเก็บข้อมูลต้นฉบับรวมถึง EXIF จึงควรส่งต่อผ่านช่องทางส่วนตัว กรณีภาพที่ถ่ายผ่านเว็บ ไฟล์ภาพส่งออกมีด้านยาวสูงสุด 1,280 px
- ขั้นเตรียมภาพอ่าน EXIF เพื่อหมุนภาพและเก็บข้อมูลกล้องที่ใช้คำนวณ จุดพิกัด GPS ถูกตัดจากชุดประมวลผล ภาพไม่มี GPS ใช้งานได้
- ผลลัพธ์ SfM เป็นกลุ่มจุดแบบ sparse หน่วยสัมพัทธ์ ดูจำนวนภาพที่ลงทะเบียนใน `benchmark.json` และตรวจความครอบคลุมก่อนใช้งานต่อ Gaussian splats เป็นผลฝึกสำหรับสร้างภาพจากมุมมองใหม่ สำหรับการวัดทางวิศวกรรมต้องมีการกำหนดมาตราส่วนและตรวจความคลาดเคลื่อนกับจุดควบคุม
- รูปที่รองรับในขั้น PC คือ JPG/JPEG/PNG ส่วนตัวดูโมเดลรองรับ PLY แบบกลุ่มจุดหรือผิว และ Gaussian PLY/SPLAT/KSPLAT/SPZ รุ่นเบราว์เซอร์ต้องรองรับ WebGL2
- ใช้ลำดับภาพตามชื่อไฟล์ เดินเปลี่ยนตำแหน่งกล้องจริง ให้แต่ละช็อตมีส่วนซ้อนทับและวัตถุหลายระยะ หมุนกล้องจากจุดเดียวอาจจับคู่ภาพได้แต่สร้างตำแหน่งสามมิติได้จำกัด

## การตรวจเผยแพร่

เลข build อยู่ที่หน้าเก็บภาพ ค่า release ใน `scan02/config.mjs` และ query ของ asset ที่เปลี่ยนใน `scan02/index.html` ต้องเป็นรุ่นเดียวกัน

```powershell
node --test scan02/tests/*.test.mjs
py -3.12 scan02\desktop\verify_pages.py
```

`verify_pages.py` เปรียบเทียบ SHA-256 ของหน้าเว็บและไฟล์ที่เกี่ยวข้องบน GitHub Pages กับ checkout ที่ใช้เผยแพร่ ดู [แผนพัฒนา](ROADMAP.md), [บันทึกความคืบหน้า](PROGRESS.md) และ [ผลทดสอบ](BENCHMARK.md)
