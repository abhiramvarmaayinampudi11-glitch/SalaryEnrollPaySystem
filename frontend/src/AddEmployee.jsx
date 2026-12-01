
import { useState } from 'react'

function AddEmployee({ onBack, onSave }) {
    const [form, setForm] = useState({
        employeeId: '',
        fullName: '',
        department: '',
        designation: '',
        joiningDate: '',
        exitDate: '',
        basicSalary: '',
        uan: '',
        esicNumber: '',
        epfEligible: true,
        epsEligible: true
    })

    const [document, setDocument] = useState(null)

    const handleChange = (e) => {
        const { name, value, type, checked } = e.target

        setForm((previousForm) => ({
            ...previousForm,
            [name]: type === 'checkbox' ? checked : value
        }))
    }

    const handleDocument = (e) => {
        const file = e.target.files[0]
        if (!file) return

        const allowedTypes = [
            'application/pdf',
            'image/jpeg',
            'image/png'
        ]

        if (!allowedTypes.includes(file.type)) {
            alert('Please upload PDF, JPG or PNG only.')
            e.target.value = ''
            return
        }

        if (file.size > 5 * 1024 * 1024) {
            alert('File size must be below 5 MB.')
            e.target.value = ''
            return
        }

        setDocument(file)
    }

    const handleSubmit = (e) => {
        e.preventDefault()

        if (form.exitDate && form.exitDate < form.joiningDate) {
            alert('Exit date cannot be before joining date.')
            return
        }

        const employee = {
            ...form,
            basicSalary: Number(form.basicSalary),
            documentName: document ? document.name : ''
        }

        onSave(employee)

        alert('Employee added successfully!')
    }

    return (
        <div className="add-employee-page">
            <div className="employee-heading">
                <div>
                    <h1>Add New Employee Record</h1>
                    <p>Home / Employee Directory / Add New Employee</p>
                </div>

                <button
                    type="button"
                    className="secondary-btn"
                    onClick={onBack}
                >
                    Back to Employee Master
                </button>
            </div>

            <form onSubmit={handleSubmit}>
                <div className="form-panel">
                    <h2>Personal & Employment Details</h2>

                    <div className="form-grid">
                        <label>
                            Employee ID *
                            <input
                                name="employeeId"
                                value={form.employeeId}
                                onChange={handleChange}
                                required
                                placeholder="Enter employee ID"
                            />
                        </label>

                        <label>
                            Full Name *
                            <input
                                name="fullName"
                                value={form.fullName}
                                onChange={handleChange}
                                required
                                placeholder="Enter full name"
                            />
                        </label>

                        <label>
                            Department *
                            <select
                                name="department"
                                value={form.department}
                                onChange={handleChange}
                                required
                            >
                                <option value="">Select Department</option>
                                <option value="HR">HR</option>
                                <option value="Finance">Finance</option>
                                <option value="Engineering">Engineering</option>
                                <option value="Sales">Sales</option>
                                <option value="Operations">Operations</option>
                            </select>
                        </label>

                        <label>
                            Designation *
                            <input
                                name="designation"
                                value={form.designation}
                                onChange={handleChange}
                                required
                                placeholder="Enter designation"
                            />
                        </label>

                        <label>
                            Date of Joining *
                            <input
                                type="date"
                                name="joiningDate"
                                value={form.joiningDate}
                                onChange={handleChange}
                                required
                            />
                        </label>

                        <label>
                            Exit Date
                            <input
                                type="date"
                                name="exitDate"
                                value={form.exitDate}
                                onChange={handleChange}
                            />
                        </label>

                        <label>
                            Basic Monthly Salary (₹) *
                            <input
                                type="number"
                                min="0"
                                name="basicSalary"
                                value={form.basicSalary}
                                onChange={handleChange}
                                required
                                placeholder="Enter basic salary"
                            />
                        </label>
                    </div>
                </div>

                <div className="form-panel">
                    <h2>Statutory & Compliance Details</h2>

                    <div className="form-grid">
                        <label>
                            UAN
                            <input
                                name="uan"
                                value={form.uan}
                                onChange={handleChange}
                                placeholder="Enter UAN"
                            />
                        </label>

                        <label>
                            ESIC / IP Number
                            <input
                                name="esicNumber"
                                value={form.esicNumber}
                                onChange={handleChange}
                                placeholder="Enter ESIC number"
                            />
                        </label>
                    </div>

                    <div className="eligibility-options">
                        <label>
                            <input
                                type="checkbox"
                                name="epfEligible"
                                checked={form.epfEligible}
                                onChange={handleChange}
                            />
                            EPF Eligible
                        </label>

                        <label>
                            <input
                                type="checkbox"
                                name="epsEligible"
                                checked={form.epsEligible}
                                onChange={handleChange}
                            />
                            EPS Eligible
                        </label>
                    </div>
                </div>

                <div className="form-panel">
                    <h2>E-Pehchan Document Upload</h2>
                    <p>Upload PDF, JPG or PNG file. Maximum size: 5 MB.</p>

                    <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png"
                        onChange={handleDocument}
                    />

                    {document && <p>Selected: {document.name}</p>}
                </div>

                <div className="form-actions">
                    <button
                        type="button"
                        className="secondary-btn"
                        onClick={onBack}
                    >
                        Cancel
                    </button>

                    <button
                        type="reset"
                        className="secondary-btn"
                        onClick={() => {
                            setForm({
                                employeeId: '',
                                fullName: '',
                                department: '',
                                designation: '',
                                joiningDate: '',
                                exitDate: '',
                                basicSalary: '',
                                uan: '',
                                esicNumber: '',
                                epfEligible: true,
                                epsEligible: true
                            })
                            setDocument(null)
                        }}
                    >
                        Reset
                    </button>

                    <button type="submit">
                        Save Employee
                    </button>
                </div>
            </form>

            <p className="form-note">
                Employee details are currently stored only in application memory.
                Backend database connection is pending.
            </p>
        </div>
    )
}

export default AddEmployee
