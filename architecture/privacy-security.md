# Lancar: privacy and security

**Scope:** design requirements for the hackathon prototype, not evidence of deployed controls. Sensors, the 5G uplink and the AI at the network edge are simulated. The AC controller is a simulation endpoint, not a connection to physical HVAC equipment.

## 1. Counts only: no faces are kept

- Occupancy monitoring exports **aggregate visitor/zone counts only**, with the minimum zone ID, event timestamp and quality metadata needed to interpret them.
- Camera video goes over 5G to the AI at the operator's network edge, where frames are analysed and dropped. Only counts and numeric readings go on to Lancar and are stored; no faces, raw frames, video, image crops, face embeddings or person identifiers reach the cloud, dashboards or logs.
- For a future real camera, counting runs at the edge. Frames are transient processing inputs, not cloud records; recording, debug snapshots and diagnostic uploads must not bypass this boundary.
- The current prototype generates synthetic counts. It does **not** demonstrate a deployed camera model, real edge video processing or verified prevention of image export.
- “Counts only” refers to human-presence data. Environmental and energy sensors still send numeric temperature, humidity, CO₂ and power/consumption readings. Zone records represent occupancy, not individual movement histories.

## 2. No demographics or identity inference

Lancar must not collect, infer, store or display age, gender, ethnicity or other demographic attributes. It must not perform facial recognition, identify returning customers or construct person-level visit/movement histories. Demographic and biometric fields are excluded from telemetry, model inputs, task payloads, dashboards and audit records.

## 3. A separate logical 5G / IoT lane

The architecture separates two data paths:

1. **IoT lane:** simulated cameras and sensors → simulated 5G uplink → simulated AI at the network edge → Lancar cloud ingestion. There is no gateway box in the shop. What reaches Lancar is counts and numeric readings, not images or crew-phone observations.
2. **Application lane:** Lancar cloud/dashboard → approved task dispatch → crew phones. This is a task-delivery path, not an occupancy-sensing path.

The separate 5G lane is a **logical architecture boundary**. It is not a claim of a provisioned 5G network slice, private 5G, dedicated radio resources, verified isolation or measured performance. No actual 5G latency, throughput, reliability or handover testing is claimed. Crew phones need not use the IoT lane; their actual access network is unconfirmed.

Wi-Fi/4G fallback is proposed and untested. Any future fallback must preserve the same counts-only payload and encryption/access requirements; it must not introduce image uploads. Routing/access policies that enforce lane separation are proposed, not verified implemented.

## 4. Crew phones get tasks and are not tracked

- Crew interfaces receive assigned tasks, reassignment instructions and minimum operational context. They are **task recipients, not sensors**.
- Do not collect GPS/location, movement trails, proximity observations, Wi-Fi/Bluetooth scans, personal phone sensor data or background presence signals for crew surveillance.
- Do not infer staff location from phone network metadata or associate crew identities with camera/zone occupancy observations. Do not generate attendance or productivity profiles from task access, network logs or phone activity.
- Task assignment may need a minimal account identifier; authenticated delivery may need a scoped session or delivery token. These are for authorisation/delivery only, not tracking identifiers. No particular identity or notification provider is confirmed.
- System security/decision logs must not become employee-monitoring data. Carrier/OS infrastructure is outside this architecture's verification scope; no claim is made that all external network metadata is absent.
- An alert to a real phone works in the demo: it arrives over mobile data.

## 5. Proposed cross-layer security controls

| Control | Design requirement | Evidence status |
|---|---|---|
| Device authentication | Unique, scoped source identities; reject unknown senders; support rotation/revocation. | Proposed; unverified |
| Encrypted links | Authenticate and encrypt sensor/gateway/cloud and application traffic, including fallback paths; validate certificates. Cellular transport alone is insufficient. | Proposed; unverified |
| RBAC | Enforce permissions server-side: managers review/approve; crew see authorised assigned tasks; public views receive only aggregate data. Scope access to the appropriate shop. | Proposed; unverified |
| Secure interfaces | Protected sign-in/sessions and least-privilege cloud APIs. Do not expose IoT ingestion credentials to crew phones. | Proposed; unverified |
| Audit logging | Record access/security events, recommendation reasons, manager decisions and simulated-plan changes; restrict log access and avoid unnecessary personal data. | Proposed; unverified |
| Data minimisation | Allowlist permitted fields; reject image, biometric, demographic and surveillance payloads at export and ingestion boundaries. | Required policy; enforcement unverified |

Do not market these controls as implemented without checking the actual code, configuration and demo. No vendor, protocol stack, identity provider or certified compliance status is asserted.

## 6. Manager approval and the simulated AC controller

Crew jobs go straight to the crew member, while roster and energy advice go to the owner for review. Cloud energy recommendations go to the manager dashboard for approve/dismiss/override. Only a fresh, authorised and environmentally safe approved choice may reach the simulated AC controller. Dismissal leaves the simulated plan unchanged; an override cannot bypass ventilation or safety constraints.

**No physical HVAC control is implemented.** The controller box represents a simulated mode/state update, not a command sent to real equipment. Lighting integration is also unconfirmed. The energy engine uses deterministic rules; optional external forecasts do not make it a trained energy-optimisation model. Savings remain scenario-based estimates when sufficient baseline/consumption information exists.

## 7. Validation before stronger claims

- Inspect example exports and logs: counts/readings only, no images, demographics or person IDs.
- For real cameras, verify local processing and block image/diagnostic export; no real camera verification is currently established.
- Inspect crew permissions, payloads and data collection: assigned tasks only, no location permissions or background tracking.
- Verify separate telemetry/application authorisation paths and identical privacy rules on fallback.
- Verify authentication, encryption, server-side RBAC, approval checks and audit access before labelling them implemented.
- Define retention periods and authorised access for telemetry, task records and security logs. Do not invent a retention period or claim counts are automatically anonymous/legal-compliant.

## Presentation wording

> Simulated cameras and sensors send video and numeric readings through a separate logical 5G/IoT lane to AI at the network edge, which turns frames into counts and drops them; only counts and readings reach Lancar's cloud platform. No faces are kept and demographics are excluded. Crew jobs go straight to the crew member, and crew phones are not used for tracking. Managers review roster and energy advice before simulated AC updates; neither physical HVAC control nor tested 5G performance is claimed. Security enforcement remains proposed until verified.
