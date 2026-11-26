import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:https";
import { fetch } from "undici";
import { buildDispatcher } from "./tlsConfig";

// Throwaway self-signed certificate for CN=localhost (SAN: localhost, 127.0.0.1).
const CERT = `-----BEGIN CERTIFICATE-----
MIIDJTCCAg2gAwIBAgIUH0SisuHNb8vOram9eQfWHtpFrzMwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJbG9jYWxob3N0MB4XDTI2MDkxMTA5Mjc1N1oXDTM2MDkw
ODA5Mjc1N1owFDESMBAGA1UEAwwJbG9jYWxob3N0MIIBIjANBgkqhkiG9w0BAQEF
AAOCAQ8AMIIBCgKCAQEAwBPbmyipnKIN2YUNK2WYTPKTcO3GUrxHGs7rlobgjlYE
K8aCRFLWTS3MIXYdgGQLS3bA3HpGrhc0yt0pYTVHSzOYm6g84Owj6rsZmWrxxtwr
ypPOLF5M+LmI1RxuNo9JApReQtJjRIYVSvGkkHGG5QZHz56lVgwJv1oDIDrjArV+
/Fm/LHuU8eXyxjf03DFJn5lL2Ivxtkit8mWPCvk/k1QEQAe46BNd7QCXa65TzGW2
7oHMvNW5UC75EEEr1CPYYwzyS7yjAb/82GAtzHjloammpI7dAbs1R6WHTSJHbSsb
2ImHIKAjGJIk2597WwX+vfVKkRBPxDghqciDKcsvDQIDAQABo28wbTAdBgNVHQ4E
FgQUWJiMZmvd7N3/CDH2/gS4yuv/3eswHwYDVR0jBBgwFoAUWJiMZmvd7N3/CDH2
/gS4yuv/3eswDwYDVR0TAQH/BAUwAwEB/zAaBgNVHREEEzARgglsb2NhbGhvc3SH
BH8AAAEwDQYJKoZIhvcNAQELBQADggEBADabmLGjoqEDmJdtmjBx9Oun7olRjDgN
2aLAxXjmQO2TJq/FJeat6nPg85Q8pBKhJrc/N8bnC+5HrkrKr2B6zDMFJ0R1sPVe
MFjsoaCSnv3mxlXBjgQIXIK3OXbdlYO81X44w9J4rca9XSLLpeX+bCiUIHJF6+ux
ehwSQB/2I5tDcfXPsnkBXqy58izV4cfd8+0LdhNufALcL2+FXM2fMzwnGivvAEz4
3OLAJc8ucyDcdLLg44nF+4R7WP14PL3K96jtjCYk9xdLxoCJVaEI3ciRP3+ZTtYw
Ch0HdZBkS02dW/9RWYR7QgRUaVBWQxgip1rwj92/XhXjTtQNChQzYzE=
-----END CERTIFICATE-----`;

const KEY = `-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDAE9ubKKmcog3Z
hQ0rZZhM8pNw7cZSvEcazuuWhuCOVgQrxoJEUtZNLcwhdh2AZAtLdsDcekauFzTK
3SlhNUdLM5ibqDzg7CPquxmZavHG3CvKk84sXkz4uYjVHG42j0kClF5C0mNEhhVK
8aSQcYblBkfPnqVWDAm/WgMgOuMCtX78Wb8se5Tx5fLGN/TcMUmfmUvYi/G2SK3y
ZY8K+T+TVARAB7joE13tAJdrrlPMZbbugcy81blQLvkQQSvUI9hjDPJLvKMBv/zY
YC3MeOWhqaakjt0BuzVHpYdNIkdtKxvYiYcgoCMYkiTbn3tbBf699UqREE/EOCGp
yIMpyy8NAgMBAAECggEADViz5JL4P30r3Nv3v3a2lPjcEYzsFW6mEDD67MGK0/PF
JBeN5gUi2p0JN0qs9RwT2YFdwv7aGhmxs5Ds4ad2lef2vYYnU3Jaco01U6mQiu1c
kPMhRd2i7Tt9zF/Ghr2rveVPrBv7WtUS9gYBayoATLoEKQ3l1itNosFfQJDm75ah
mtAY4njCePvMX2wtT5BNqvS25gsG9xNLSxZnNufNc/VoMC/+rxsp0Zqay5296ppJ
5H2Tdbn3Q4AncqLscfDHeJSJsANXzPu3biJ5E2AOrLBq/Plrqv4kMyP6Fp1mxTmX
P7W21AEG8tjGKFe9j6+V2XBZpEv1u+SLyKnfj/vBMQKBgQD3RXlg+0GY4Oj8E9LK
ySea9/8v2c8qS/uWtYu0gBjvNyJTcHZ64JPosszGsYDNmAYmGW3pIzIqRQWTvjXD
LwbZ6VGNT2GX5IsjXWCNPV2a8x1IcoJtdOO3RAyAb7bFfpr1AGX2yC0RcCNcDlM0
JMX64Prkva6G3NQC6CZg8Aiv9QKBgQDG25yihPiu3htA7XKbDkWRWfR+plKV9TJ9
M74E2yb5+nXfdKogEdTfoUK8sUPz5p1R2E1ys18WeIHWHv0UENISa+b8DhcWmfMZ
mB/DAmrrXzGWV82Rh0l8/H7FMI4f4igMwwDus6jJUIajfIe2sXCj6OwYdFB6T/J6
ai4P8dKLuQKBgAjjon1uCumoDDgjrkxD9vyHNdFOjzgCC0VbuW3/vOW8oatGO7wn
Hqoa42mxL+Q0NuRfvafH8CG84XpyOBSQODrVPG1MEUIYoTfgP3xUXG0ZmE/mbfHp
ZdZMx/ZGDdgDuSZdoUzB3Xzm/x5sFWmmeMeQFvTqLMAEaErCdb6+YlGRAoGAQsW/
RLsNnfoqgJS6pOIX7gScmmJS3NOmjm/vYEYOQmYdalkMPxR9vFGzzRRg0uce8DqH
Vvpv9WWlgzaImFJFl7Xvq7c3fXlYLcHs+Fg5eqtORUNaXYFl5bgLAT+amY4hEJfy
GjTtehu1+fN4xpmyTveJP3TfCRMLQpugt+3lWtECgYEApPqBOnTdD3M6Kw5gP54t
IDrQRo4SH7nugdQ6b/Sw5v1IO01pmpXhk/ZESNCbl4rzsD3I8m5BISyNbNuyVf9H
AQsZQC+QKaphA79IcKvwzGxxu1B8ixDiYICa2XregiHmfcjjDjhLGDnxYUmcRYy9
y2VqK1/nNk0mC7jyssW0znE=
-----END PRIVATE KEY-----`;

let server: Server;
let url: string;

async function startServer() {
  server = createServer({ cert: CERT, key: KEY }, (_req, res) => {
    res.statusCode = 200;
    res.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing test port");
  url = `https://127.0.0.1:${address.port}/`;
}

beforeAll(startServer);

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

describe("TLS dispatcher policy", () => {
  it("rejects a self-signed certificate with default settings", async () => {
    const dispatcher = buildDispatcher({
      validateCertificates: true,
      caCert: "",
    });
    try {
      const error = await fetch(url, { dispatcher }).catch((e) => e);
      expect(error).toBeInstanceOf(Error);
      // Undici wraps TLS failures in "fetch failed"; the cause carries the detail.
      expect(String(error.cause?.message ?? error.message)).toMatch(
        /self-signed certificate/,
      );
    } finally {
      await dispatcher.close();
    }
  });

  it("accepts a self-signed certificate when validation is disabled", async () => {
    const dispatcher = buildDispatcher({
      validateCertificates: false,
      caCert: "",
    });
    try {
      const res = await fetch(url, { dispatcher });
      expect(res.status).toBe(200);
    } finally {
      await dispatcher.close();
    }
  });

  it("accepts a self-signed certificate when its CA is trusted", async () => {
    const dispatcher = buildDispatcher({
      validateCertificates: true,
      caCert: CERT,
    });
    try {
      const res = await fetch(url, { dispatcher });
      expect(res.status).toBe(200);
    } finally {
      await dispatcher.close();
    }
  });
});
