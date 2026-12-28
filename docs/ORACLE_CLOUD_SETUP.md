# Oracle Cloud Firewall Setup (Open Port `9119` for Hermes Dashboard)

> **Privacy note:** The screenshots below are from a real Oracle Cloud console walkthrough. Before publishing a public fork, replace or blur any public IP, compartment name, or OCID.

Even after `setup.sh --start-dashboard` opens `9119/tcp` inside the VPS (`firewalld`), Oracle Cloud blocks inbound traffic until you add **one Ingress Rule** to your VCN's **Default Security List**.

---

## Step 1 — Go to your Instance VNIC `Details` tab

Open your Compute Instance → **Attached VNICs** → click your VNIC → **`Details`** tab.  
Click the blue **Subnet** link (for example `arm-public-subnet`).

![VNIC Details tab showing the blue Subnet link](images/oracle-cloud/01-vnic-details-subnet.png)

> **Common mistake #1 — do NOT click the VNIC's `Security` tab:**  
> That tab only shows *Security attributes*, not firewall rules. Go back to **`Details`** and click your **Subnet** link instead.
>
> ![Wrong tab: VNIC Security attributes](images/oracle-cloud/02-wrong-vnic-security-tab.png)

---

## Step 2 — From your Subnet, jump to the VCN (`← <your-vcn>`)

On your Subnet page, click the back link **`← arm-vcn`** at the top-left (or click the Subnet's **`Security`** tab).

![Subnet Details page](images/oracle-cloud/03-subnet-page.png)

> **Common mistake #2 — do NOT click `Default Route Table`:**  
> Route Tables do not control open ports. If you land on **Default Route Table**, click **`← arm-vcn`** above the heading to return to the VCN.
>
> ![Wrong page: Default Route Table](images/oracle-cloud/04-wrong-route-table.png)

---

## Step 3 — Open VCN → `Security` → `Default Security List`

Inside your VCN, click the **`Security`** tab, then click **`Default Security List for ...`**.

![VCN Security Lists tab](images/oracle-cloud/05-vcn-security-lists.png)

---

## Step 4 — Click the `Security rules` tab

Inside the Default Security List, switch from `Details` to **`Security rules`**.

![Default Security List Details tab](images/oracle-cloud/06-default-security-list.png)

---

## Step 5 — Click `Add Ingress Rules`

Click **`Add Ingress Rules`** and enter ONLY these three fields (leave Stateless unchecked and Source Port Range empty):

| Field | Value |
| --- | --- |
| **Source Type** | `CIDR` |
| **Source CIDR** | `0.0.0.0/0` *(recommended: your home IP `/32`)* |
| **IP Protocol** | `TCP` |
| **Destination Port Range** | `9119` |

![Ingress Rules table with Add Ingress Rules button](images/oracle-cloud/07-ingress-rules-add-button.png)

---

## Step 6 — Confirm the rule appears

You should now see a row for **`0.0.0.0/0` | `TCP` | `All` | `9119`**.

![Confirmed TCP 9119 ingress rule](images/oracle-cloud/08-ingress-rule-9119-added.png)

Now open your dashboard in a browser: **`http://<YOUR_VPS_IP>:9119`**.  
See [DASHBOARD_LOGIN.md](DASHBOARD_LOGIN.md) for username/password, changing your password, and login troubleshooting.
